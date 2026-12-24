@echo off
rem Avlu'yu cift tiklayarak baslatir: sunucuyu acar, hazir olunca tarayicida sayfayi acar.
rem Kod degisince bu dosyayi degistirmek gerekmez; gelistirme modu degisiklikleri kendisi yukler.
rem NOT: Bu dosyada Turkce karakter kullanma; cmd.exe dosyayi eski kod sayfasiyla okur ve komutlar bozulur.
title Avlu
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto nonode

rem Zaten calisiyorsa ikinci kez baslatma, sadece sayfayi ac.
curl.exe -s -o nul -m 2 http://localhost:5173
if not errorlevel 1 goto already

if exist node_modules\vite goto run
echo Ilk calistirma: paketler kuruluyor...
call npm install
if errorlevel 1 goto fail

:run
rem Sunucu hazir olunca tarayiciyi ac (en fazla 60 sn bekler).
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for($i=0;$i -lt 60;$i++){try{Invoke-WebRequest http://localhost:5173 -UseBasicParsing -TimeoutSec 1 | Out-Null; Start-Process 'http://localhost:5173/'; break}catch{Start-Sleep 1}}"
echo.
echo  Avlu calisiyor: http://localhost:5173
echo  Kapatmak icin bu pencereyi kapat.
echo.
call npm run dev
goto fail

:already
echo Avlu zaten calisiyor, sayfa aciliyor...
start "" http://localhost:5173/
timeout /t 3 >nul
exit /b 0

:nonode
echo Node.js bulunamadi. https://nodejs.org adresinden Node 22.13 ya da ustunu (LTS) kur, sonra yeniden dene.

:fail
echo.
echo Bir sorun oldu. Bu pencerede yazani kopyalayip gonder.
pause
exit /b 1
