#include <napi.h>

#include <windows.h>

#include <cstdint>
#include <thread>

namespace {

Napi::ThreadSafeFunction g_tsfn;
std::thread g_thread;
DWORD g_threadId = 0;

bool Down(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }

LRESULT CALLBACK KeyboardProc(int nCode, WPARAM wParam, LPARAM lParam) {
  if (nCode == HC_ACTION) {
    const auto* k = reinterpret_cast<const KBDLLHOOKSTRUCT*>(lParam);
    uint32_t code = k->scanCode;
    if (!code) {
      // An injected key with no scan code: keep the E0 the mapping returns, or an arrow sent without KEYEVENTF_EXTENDEDKEY reads as its numpad twin.
      const UINT ex = MapVirtualKeyW(k->vkCode, MAPVK_VK_TO_VSC_EX);
      code = (ex & 0xFF) | ((ex & 0xFF00) == 0xE000 ? 0xE000 : 0);
    }
    if (k->flags & LLKHF_EXTENDED) code |= 0xE000;
    const bool down = wParam == WM_KEYDOWN || wParam == WM_SYSKEYDOWN;
    // Live state, not a tracked mask: a release missed while another window had focus cannot stick.
    const uint32_t packed = (code & 0xFFFF) | (down ? 1u << 16 : 0) | (Down(VK_CONTROL) ? 1u << 17 : 0) |
                            (Down(VK_MENU) ? 1u << 18 : 0) | (Down(VK_SHIFT) ? 1u << 19 : 0) |
                            ((k->vkCode & 0xFF) << 20);
    g_tsfn.NonBlockingCall(reinterpret_cast<void*>(static_cast<uintptr_t>(packed)),
                           [](Napi::Env env, Napi::Function cb, void* data) {
                             cb.Call({Napi::Number::New(env, static_cast<double>(reinterpret_cast<uintptr_t>(data)))});
                           });
  }
  // Never consume: the key must still reach the focused app.
  return CallNextHookEx(nullptr, nCode, wParam, lParam);
}

Napi::Value Start(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  if (g_thread.joinable()) return env.Undefined();
  if (info.Length() < 1 || !info[0].IsFunction()) {
    Napi::TypeError::New(env, "expected (onKey: (packed: number) => void)").ThrowAsJavaScriptException();
    return env.Undefined();
  }

  // Unbounded queue: a dropped key-up would latch a hold-mode push-to-talk open.
  g_tsfn = Napi::ThreadSafeFunction::New(env, info[0].As<Napi::Function>(), "WinKeyhook", 0, 1);

  HANDLE ready = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  bool installed = false;
  g_thread = std::thread([ready, &installed] {
    // Windows silently removes a low-level hook whose thread misses LowLevelHooksTimeout.
    SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_TIME_CRITICAL);
    MSG msg;
    PeekMessageW(&msg, nullptr, WM_USER, WM_USER, PM_NOREMOVE);  // creates the queue WM_QUIT is posted to
    g_threadId = GetCurrentThreadId();
    HHOOK hook = SetWindowsHookExW(WH_KEYBOARD_LL, KeyboardProc, GetModuleHandleW(nullptr), 0);
    installed = hook != nullptr;
    SetEvent(ready);
    if (!hook) return;
    while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
    }
    UnhookWindowsHookEx(hook);
  });
  WaitForSingleObject(ready, INFINITE);
  CloseHandle(ready);

  if (!installed) {
    g_thread.join();
    g_tsfn.Release();
    Napi::Error::New(env, "SetWindowsHookExW(WH_KEYBOARD_LL) failed").ThrowAsJavaScriptException();
  }
  return env.Undefined();
}

Napi::Value Stop(const Napi::CallbackInfo& info) {
  if (g_thread.joinable()) {
    PostThreadMessageW(g_threadId, WM_QUIT, 0, 0);
    g_thread.join();
    g_tsfn.Release();
  }
  return info.Env().Undefined();
}

Napi::Value IsKeyDown(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  return Napi::Boolean::New(env, info.Length() > 0 && info[0].IsNumber() && Down(info[0].As<Napi::Number>().Int32Value()));
}

Napi::Object Init(Napi::Env env, Napi::Object exports) {
  exports.Set("isKeyDown", Napi::Function::New(env, IsKeyDown));
  exports.Set("start", Napi::Function::New(env, Start));
  exports.Set("stop", Napi::Function::New(env, Stop));
  return exports;
}

}  // namespace

NODE_API_MODULE(win_keyhook, Init)
