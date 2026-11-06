#include <napi.h>

#include <string>
#include <vector>

#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Media.SpeechSynthesis.h>
#include <winrt/Windows.Storage.Streams.h>

using winrt::Windows::Media::SpeechSynthesis::SpeechSynthesizer;
using winrt::Windows::Media::SpeechSynthesis::VoiceGender;
using winrt::Windows::Storage::Streams::DataReader;

namespace {

// Runs only on libuv pool threads, never Electron's main thread, whose STA an MTA init would break.
// A blocking .get() is illegal on an STA, so the pool thread joins the MTA.
void EnsureApartment() {
  thread_local bool initialized = false;
  if (initialized) return;
  try {
    winrt::init_apartment(winrt::apartment_type::multi_threaded);
  } catch (winrt::hresult_error const&) {
  }
  initialized = true;
}

class PromiseWorker : public Napi::AsyncWorker {
 public:
  explicit PromiseWorker(Napi::Env env)
      : Napi::AsyncWorker(env), deferred_(Napi::Promise::Deferred::New(env)) {}
  Napi::Promise Promise() { return deferred_.Promise(); }

 protected:
  void Execute() final {
    try {
      EnsureApartment();
      Run();
    } catch (winrt::hresult_error const& e) {
      SetError(winrt::to_string(e.message()));
    } catch (...) {
      SetError("speech synthesis failed");
    }
  }
  virtual void Run() = 0;
  void OnError(Napi::Error const& e) final { deferred_.Reject(e.Value()); }
  Napi::Promise::Deferred deferred_;
};

struct VoiceInfo {
  std::string id;
  std::string lang;
  bool female;
};

class VoicesWorker : public PromiseWorker {
 public:
  using PromiseWorker::PromiseWorker;

 protected:
  void Run() override {
    for (auto const& v : SpeechSynthesizer::AllVoices()) {
      voices_.push_back({winrt::to_string(v.Id()), winrt::to_string(v.Language()),
                         v.Gender() == VoiceGender::Female});
    }
  }
  void OnOK() override {
    Napi::Env env = Env();
    auto list = Napi::Array::New(env, voices_.size());
    for (uint32_t i = 0; i < voices_.size(); ++i) {
      auto o = Napi::Object::New(env);
      o.Set("id", voices_[i].id);
      o.Set("lang", voices_[i].lang);
      o.Set("gender", voices_[i].female ? "female" : "male");
      list.Set(i, o);
    }
    deferred_.Resolve(list);
  }

 private:
  std::vector<VoiceInfo> voices_;
};

class SynthesizeWorker : public PromiseWorker {
 public:
  SynthesizeWorker(Napi::Env env, winrt::hstring text, winrt::hstring voiceId, double pitch, double rate)
      : PromiseWorker(env), text_(std::move(text)), voiceId_(std::move(voiceId)), pitch_(pitch), rate_(rate) {}

 protected:
  void Run() override {
    SpeechSynthesizer synth;
    if (!voiceId_.empty()) {
      for (auto const& v : SpeechSynthesizer::AllVoices()) {
        if (v.Id() == voiceId_) {
          synth.Voice(v);
          break;
        }
      }
    }
    synth.Options().AudioPitch(pitch_);
    synth.Options().SpeakingRate(rate_);
    auto stream = synth.SynthesizeTextToStreamAsync(text_).get();
    auto size = static_cast<uint32_t>(stream.Size());
    DataReader reader(stream.GetInputStreamAt(0));
    reader.LoadAsync(size).get();
    bytes_.resize(size);
    reader.ReadBytes(bytes_);
  }
  void OnOK() override {
    deferred_.Resolve(Napi::Buffer<uint8_t>::Copy(Env(), bytes_.data(), bytes_.size()));
  }

 private:
  winrt::hstring text_;
  winrt::hstring voiceId_;
  double pitch_;
  double rate_;
  std::vector<uint8_t> bytes_;
};

winrt::hstring ToHString(Napi::Value v) {
  std::u16string s = v.As<Napi::String>().Utf16Value();
  return winrt::hstring(reinterpret_cast<wchar_t const*>(s.data()), static_cast<uint32_t>(s.size()));
}

Napi::Value Voices(Napi::CallbackInfo const& info) {
  auto* worker = new VoicesWorker(info.Env());
  auto promise = worker->Promise();
  worker->Queue();
  return promise;
}

Napi::Value Synthesize(Napi::CallbackInfo const& info) {
  Napi::Env env = info.Env();
  if (info.Length() < 4 || !info[0].IsString() || !info[1].IsString() || !info[2].IsNumber() ||
      !info[3].IsNumber()) {
    Napi::TypeError::New(env, "synthesize(text, voiceId, pitch, rate)").ThrowAsJavaScriptException();
    return env.Undefined();
  }
  auto* worker = new SynthesizeWorker(env, ToHString(info[0]), ToHString(info[1]),
                                      info[2].As<Napi::Number>().DoubleValue(),
                                      info[3].As<Napi::Number>().DoubleValue());
  auto promise = worker->Promise();
  worker->Queue();
  return promise;
}

Napi::Object Init(Napi::Env env, Napi::Object exports) {
  exports.Set("voices", Napi::Function::New(env, Voices));
  exports.Set("synthesize", Napi::Function::New(env, Synthesize));
  return exports;
}

}  // namespace

NODE_API_MODULE(win_tts, Init)
