@echo off
rem TinyASR dvigateli va kursor yordamchisini yig'ish (MSVC Build Tools kerak).
setlocal
cd /d "%~dp0\..\core"
where cl >nul 2>&1
if errorlevel 1 (
  echo vcvars64 muhitini chaqiring yoki bu faylni "x64 Native Tools Command Prompt" da ishga tushiring.
  exit /b 1
)
cl /nologo /O2 /std:c++17 /I . stt_stream.cpp tinyasr.lib ws2_32.lib ntdll.lib userenv.lib advapi32.lib bcrypt.lib synchronization.lib /Fe:stt_stream.exe
cl /nologo /O2 /std:c++17 win_target.cpp /Fe:win_target.exe user32.lib
