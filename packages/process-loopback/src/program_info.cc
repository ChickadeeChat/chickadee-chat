#include "program_info.h"

#include <windows.h>
#include <tlhelp32.h>

#include <cwchar>
#include <vector>

namespace {

Napi::String Wide(Napi::Env env, const wchar_t* text, size_t length) {
  return Napi::String::New(env, reinterpret_cast<const char16_t*>(text), length);
}

}  // namespace

// One snapshot, no handle per process: a game whose anti-cheat strips access to it is still listed.
Napi::Value ProcessNames(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  Napi::Array names = Napi::Array::New(env);
  const HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
  if (snapshot == INVALID_HANDLE_VALUE) return names;
  PROCESSENTRY32W entry{};
  entry.dwSize = sizeof(entry);
  uint32_t i = 0;
  for (BOOL ok = Process32FirstW(snapshot, &entry); ok; ok = Process32NextW(snapshot, &entry)) {
    names.Set(i++, Wide(env, entry.szExeFile, wcsnlen(entry.szExeFile, MAX_PATH)));
  }
  CloseHandle(snapshot);
  return names;
}

// `covers` is the whole monitor, taskbar included; a maximized window is never counted, since with an
// auto-hidden taskbar any maximized app would.
Napi::Value ForegroundWindow(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  const HWND hwnd = GetForegroundWindow();
  DWORD pid = 0;
  if (!hwnd || !GetWindowThreadProcessId(hwnd, &pid) || pid == 0) return env.Null();

  RECT window{};
  MONITORINFO monitor{};
  monitor.cbSize = sizeof(monitor);
  const bool covers = !IsIconic(hwnd) && !IsZoomed(hwnd) && GetWindowRect(hwnd, &window) &&
                      GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &monitor) &&
                      window.left <= monitor.rcMonitor.left && window.top <= monitor.rcMonitor.top &&
                      window.right >= monitor.rcMonitor.right && window.bottom >= monitor.rcMonitor.bottom;

  Napi::Object out = Napi::Object::New(env);
  out.Set("pid", Napi::Number::New(env, static_cast<double>(pid)));
  out.Set("covers", Napi::Boolean::New(env, covers));
  return out;
}

Napi::Value ProcessPath(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  if (info.Length() < 1 || !info[0].IsNumber()) {
    Napi::TypeError::New(env, "processPath expects a numeric pid").ThrowAsJavaScriptException();
    return env.Null();
  }
  const DWORD pid = info[0].As<Napi::Number>().Uint32Value();
  const HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (!process) return env.Null();
  std::vector<wchar_t> path(32768);
  DWORD length = static_cast<DWORD>(path.size());
  const BOOL ok = QueryFullProcessImageNameW(process, 0, path.data(), &length);
  CloseHandle(process);
  return ok ? static_cast<Napi::Value>(Wide(env, path.data(), length)) : env.Null();
}

Napi::Value ProductName(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  if (info.Length() < 1 || !info[0].IsString()) {
    Napi::TypeError::New(env, "productName expects a path").ThrowAsJavaScriptException();
    return env.Null();
  }
  const std::u16string path16 = info[0].As<Napi::String>().Utf16Value();
  const wchar_t* path = reinterpret_cast<const wchar_t*>(path16.c_str());

  DWORD ignored = 0;
  const DWORD size = GetFileVersionInfoSizeW(path, &ignored);
  if (size == 0) return env.Null();
  std::vector<BYTE> data(size);
  if (!GetFileVersionInfoW(path, 0, size, data.data())) return env.Null();

  struct Translation {
    WORD language;
    WORD codePage;
  }* translations = nullptr;
  UINT bytes = 0;
  if (!VerQueryValueW(data.data(), L"\\VarFileInfo\\Translation", reinterpret_cast<void**>(&translations), &bytes) ||
      bytes < sizeof(Translation)) {
    return env.Null();
  }
  for (const wchar_t* key : {L"ProductName", L"FileDescription"}) {
    wchar_t query[64];
    swprintf_s(query, L"\\StringFileInfo\\%04x%04x\\%s", translations[0].language, translations[0].codePage, key);
    wchar_t* value = nullptr;
    UINT length = 0;
    if (VerQueryValueW(data.data(), query, reinterpret_cast<void**>(&value), &length) && length > 1) {
      return Wide(env, value, wcsnlen(value, length));
    }
  }
  return env.Null();
}
