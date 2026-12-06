#include <napi.h>

#include "loopback_capture.h"
#include "pid_resolver.h"
#include "program_info.h"

namespace {

Napi::Object Init(Napi::Env env, Napi::Object exports) {
  exports.Set("resolvePidFromHwnd", Napi::Function::New(env, ResolvePidFromHwnd));
  exports.Set("start", Napi::Function::New(env, StartCapture));
  exports.Set("stop", Napi::Function::New(env, StopCapture));
  exports.Set("processNames", Napi::Function::New(env, ProcessNames));
  exports.Set("foregroundWindow", Napi::Function::New(env, ForegroundWindow));
  exports.Set("processPath", Napi::Function::New(env, ProcessPath));
  exports.Set("productName", Napi::Function::New(env, ProductName));
  RegisterCaptureTeardown(env);
  return exports;
}

}  // namespace

NODE_API_MODULE(process_loopback, Init)
