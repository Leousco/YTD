@echo off
setlocal
cd /d "%~dp0"

if not exist "web\dist\index.html" (
    echo ERROR: web\dist is missing. Build the frontend first:
    echo   cd web
    echo   npm install
    echo   npm run build
    echo.
    pause
    exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
    echo Node/npm not found. Using the existing web\dist folder.
) else (
    echo Building frontend...
    pushd web
    call npm run build
    if errorlevel 1 (
        popd
        echo.
        echo ERROR: npm run build failed.
        pause
        exit /b 1
    )
    popd
)

echo.
echo Building Streamgrab.exe...
if not exist "build" mkdir "build"
python -m PyInstaller --noconfirm --clean --onefile --windowed --name Streamgrab --icon "%~dp0asset\Streamgrab.ico" "--add-data=%~dp0web\dist;web/dist" --collect-all yt_dlp --collect-all webview --collect-all pythonnet --hidden-import webview.platforms.winforms --specpath "%~dp0build" --distpath "%~dp0." --workpath "%~dp0build\pyinstaller" "%~dp0exe_entry.py"
if errorlevel 1 (
    echo.
    echo Streamgrab.exe could not be built. Check that the build requirements are installed.
    pause
    exit /b 1
)

echo.
echo BUILD SUCCEEDED
echo Exe: %~dp0Streamgrab.exe
for %%F in ("%~dp0Streamgrab.exe") do echo Timestamp: %%~tF
pause
exit /b 0
