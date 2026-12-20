@echo off
rem One-click local setup for the POS store (Windows). Safe to run again.
cd /d "%~dp0"
echo POS setup %date% %time% > setup-log.txt

call :step "1/5 Settings file"        node scripts\setup-env.cjs || goto fail
call :step "2/5 Installing packages"  npm install --no-audit --no-fund || goto fail
call :step "3/5 Checking database"    node scripts\check-db.cjs || goto fail
call :step "4/5 Creating tables"      npm run db:migrate || goto fail
call :step "5/5 Loading sample data"  npm run db:seed || goto fail

echo Starting the four apps in their own windows...
start "POS API" cmd /k npm run dev:api
timeout /t 6 /nobreak >nul
start "POS Till" cmd /k npm run dev:pos
start "POS Back office" cmd /k npm run dev:admin
start "POS Member portal" cmd /k npm run dev:customer
echo SETUP OK >> setup-log.txt
echo.
echo All done. Keep the four new windows open while you use the apps.
echo   Till:          http://localhost:5173
echo   Back office:   http://localhost:3001
echo   Member portal: http://localhost:5174
echo Sign-in details and the till's device key are in setup-log.txt
echo.
pause
exit /b 0

:step
echo %~1...
echo. >> setup-log.txt
echo ===== %~1 ===== >> setup-log.txt
shift
call %1 %2 %3 %4 %5 %6 >> setup-log.txt 2>&1
exit /b %errorlevel%

:fail
echo SETUP FAILED >> setup-log.txt
echo.
echo Setup stopped. The reason is at the end of setup-log.txt:
echo.
powershell -NoProfile -Command "Get-Content setup-log.txt -Tail 15"
echo.
pause
exit /b 1
