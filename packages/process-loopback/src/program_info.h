#pragma once

#include <napi.h>

// What "Playing X" reads about running programs. JS signatures:
//   processNames(): string[]                                  every running process's exe file name
//   foregroundWindow(): { pid: number, covers: boolean } | null
//   processPath(pid: number): string | null
//   productName(path: string): string | null                  ProductName, else FileDescription
Napi::Value ProcessNames(const Napi::CallbackInfo& info);
Napi::Value ForegroundWindow(const Napi::CallbackInfo& info);
Napi::Value ProcessPath(const Napi::CallbackInfo& info);
Napi::Value ProductName(const Napi::CallbackInfo& info);
