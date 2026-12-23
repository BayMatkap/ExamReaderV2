@echo off
setlocal
if "%~2"=="" exit /b 1
call "%~1" x64 >nul || exit /b 1
cl /nologo /std:c++17 /EHsc /O2 /MD /I "%~2\include" /I "%~dp0..\core" "%~dp0..\core\scanner.cpp" "%~dp0cli.cpp" /Fe:scan.exe /link /LIBPATH:"%~2\x64\vc16\lib" opencv_world4120.lib
