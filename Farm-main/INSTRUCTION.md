# 📋 Kumpletong Gabay sa Pag-install at Pagpapagana ng ALPASFARM Smart Livestock System

Ang dokumentong ito ang opisyal at kumpletong gabay para sa ALPASFARM sa **Windows**. Nilalaman nito ang lahat ng hakbang mula sa pag-install ng mga kinakailangang software (*prerequisites*), pag-setup ng mga files at configuration, hanggang sa pagpapagana ng buong system gamit ang `start.bat` o terminal, at pag-access dito mula sa cellphone gamit ang Cloudflare.

---

## 📑 Talaan ng Nilalaman
1. [Arkitektura ng System (Paano Ito Gumagana)](#1-arkitektura-ng-system)
2. [Mga Kinakailangan Bago Mag-umpisa (Prerequisites)](#2-mga-kinakailangan-bago-mag-umpisa)
3. [Hakbang-hakbang na Pag-install (Installation Guide)](#3-hakbang-hakbang-na-pag-install)
   - [Hakbang 1: Pag-extract ng Codebase](#hakbang-1-pag-extract-ng-codebase)
   - [Hakbang 2: Pag-install ng Node.js Dependencies](#hakbang-2-pag-install-ng-nodejs-dependencies)
   - [Hakbang 3: Pag-install ng Python Dependencies](#hakbang-3-pag-install-ng-python-dependencies)
   - [Hakbang 4: Pagsusuri ng AI Model Weights (`best.pt`)](#hakbang-4-pagsusuri-ng-ai-model-weights)
   - [Hakbang 5: Paglalagay ng `cloudflared.exe`](#hakbang-5-paglalagay-ng-cloudflaredexe)
   - [Hakbang 6: Pagsasaayos ng `.env` Settings at CCTV IP](#hakbang-6-pagsasaayos-ng-env-settings-at-cctv-ip)
   - [Hakbang 7: Pagpapatakbo ng Diagnostics at Tests](#hakbang-7-pagpapatakbo-ng-diagnostics-at-tests)
4. [Hakbang-hakbang na Pagpapagana ng System (How to Run)](#4-hakbang-hakbang-na-pagpapagana-ng-system)
   - [Paraan A: One-Click / Terminal Launcher (`start.bat`)](#paraan-a-one-click--terminal-launcher-startbat)
   - [Paraan B: Mano-manong Pagpapatakbo sa Terminal (Manual CLI)](#paraan-b-mano-manong-pagpapatakbo-sa-terminal-manual-cli)
   - [Paano Isara ang Lahat (`stop.bat`)](#paano-isara-ang-lahat-stopbat)
5. [Paano Buksan at Gamitin ang System](#5-paano-buksan-at-gamitin-ang-system)
   - [Lokal na Pag-access (Sa Kompyuter)](#a-lokal-na-pag-access-sa-kompyuter)
   - [Malayuang Pag-access (Sa Cellphone / Mobile Data)](#b-malayuang-pag-access-sa-cellphone--mobile-data)
   - [Paggamit ng "Camera sa Gate" (Livestock Monitoring)](#c-paggamit-ng-camera-sa-gate-livestock-monitoring)
   - [Pagsasagawa ng Overnight Return Count](#d-pagsasagawa-ng-overnight-return-count)
6. [Mga Tampok sa Katumpakan at Pagiging Maaasahan (Accuracy & Stability)](#6-mga-tampok-sa-katumpakan-at-pagiging-maaasahan)
7. [Paglutas sa mga Karaniwang Problema (Troubleshooting)](#7-paglutas-sa-mga-karaniwang-problema)

---

## 1. 🏛️ Arkitektura ng System

Binubuo ang ALPASFARM ng apat (4) na magkakaugnay na serbisyo na sabay-sabay na tumatakbo:

```
[ Tapo C320WS CCTV ] (192.168.1.100 o Auto-discovered IP)
        │
        ▼ (RTSP Video Stream via Port 554)
[ Camera Gateway ] (Python - 15 FPS Preview / 6 FPS OpenCV)
        │
        ├─► [ ML Detection Server ] (FastAPI / YOLOv11 Model sa Port 8000)
        │       └─► Nagbabalik ng Detections, Confidences, at Tracking IDs
        │
        ▼ (HTTP REST API / Frame Relay)
[ ALPASFARM Web App ] (Vite / React Dashboard sa Port 5173)
        │
        ▼ (HTTP/2 Encrypted Tunnel)
[ Cloudflare Tunnel ] (cloudflared.exe)
        │
        ▼ (Pampublikong HTTPS Link)
[ Remote User / Cellphone Kahit Saan sa Mundo ]
```

* **Vite React Web App (Port 5173):** Ang user interface para sa pamamahala ng bukid (hayop, bakuna, benta, gamutan, at live camera monitoring).
* **FastAPI ML Server (Port 8000):** Ang AI engine na nagpoproseso ng mga kuha gamit ang YOLO model (`ml-server/models/active/best.pt`) para sa kambing at tupa.
* **Camera Gateway (`gateway.py`):** Kumukuha ng live stream mula sa Tapo camera via RTSP, nag-aalis ng false detections, sumusubaybay sa direksyon ng tawid gamit ang ByteTrack, at nagpapadala ng frames sa web dashboard.
* **Cloudflare Tunnel (`cloudflared.exe`):** Nagbibigay ng ligtas at libreng HTTPS URL upang mabuksan ang dashboard sa cellphone nang hindi kailangang mag-port forward sa router.

---

## 2. 💻 Mga Kinakailangan Bago Mag-umpisa

Bago patakbuhin ang system, siguraduhing naka-install ang mga sumusunod sa inyong Windows PC:

1. **Operating System:** Windows 10 o Windows 11 (64-bit)
2. **Node.js:** Bersyon 18.x o 20.x LTS ([I-download dito](https://nodejs.org/))
   * Default installation path: `C:\Program Files\nodejs`
3. **Python:** Bersyon 3.10 o 3.11 ([I-download dito](https://www.python.org/downloads/))
   * *Mahalaga:* Siguraduhing lagyan ng tsek ang **"Add Python to PATH"** habang nag-i-install.
   * Path sa PC na ito: `C:\Users\admin\AppData\Local\Programs\Python\Python311`
4. **Tapo C320WS CCTV:**
   * Naka-on at nakakonekta sa parehong Wi-Fi router o switch ng kompyuter (hal. sa pamamagitan ng LAN cable o Wi-Fi).
   * May Camera Account na nagawa sa Tapo App (Username at Password para sa RTSP).
5. **Git (Opsyonal):** Para sa pag-clone ng codebase.

---

## 3. 🛠️ Hakbang-hakbang na Pag-install

Sundin ang mga sumusunod na hakbang para sa unang beses na pag-setup ng system:

### Hakbang 1: Pag-extract ng Codebase
Ilagay ang proyekto sa nais na folder, halimbawa:
`C:\Users\admin\Downloads\Farm-main\Farm-main`

Buksan ang **PowerShell** o **Command Prompt** bilang Administrator at magtungo sa naturang folder:
```powershell
cd C:\Users\admin\Downloads\Farm-main\Farm-main
```

---

### Hakbang 2: Pag-install ng Node.js Dependencies
I-install ang lahat ng JavaScript at React packages na kailangan ng web application:
```powershell
npm install
```
*Tandaan:* Kapag matagumpay, lilitaw ang folder na `node_modules`.

---

### Hakbang 3: Pag-install ng Python Dependencies
I-update muna ang `pip` at i-install ang lahat ng kinakailangang Python packages para sa Machine Learning at Camera Gateway:

```powershell
# 1. I-upgrade ang pip
python -m pip install --upgrade pip

# 2. I-install ang Gateway dependencies
cd C:\Users\admin\Downloads\Farm-main\Farm-main\camera-gateway
python -m pip install -r requirements.txt

# 3. I-install ang ML Server dependencies
cd C:\Users\admin\Downloads\Farm-main\Farm-main\ml-server
python -m pip install -r requirements.txt
```

*Kung kailangan i-install nang isahan, ang mga pangunahing library ay:*
```powershell
python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
python -m pip install ultralytics opencv-python pillow requests python-dotenv fastapi uvicorn[standard] lap
```

---

### Hakbang 4: Pagsusuri ng AI Model Weights
Tiyaking naroroon ang trained model weights file:
* **Lokasyon:** `C:\Users\admin\Downloads\Farm-main\Farm-main\ml-server\models\active\best.pt`
* **Sukat:** Humigit-kumulang 5.4 MB.
* *Paalala:* Ang modelong ito ay sinanay na kumilala ng **Kambing (Goat)** at **Tupa (Sheep)**.

---

### Hakbang 5: Paglalagay ng `cloudflared.exe`
Tiyaking ang `cloudflared.exe` ay nasa alinman sa mga sumusunod na folder:
* `C:\Users\admin\Downloads\Farm-main\cloudflared.exe` O
* `C:\Users\admin\Downloads\Farm-main\Farm-main\cloudflared.exe`

*(Kung wala pa, maaari itong i-download nang libre mula sa opisyal na [Cloudflare GitHub Releases](https://github.com/cloudflare/cloudflared/releases)).*

---

### Hakbang 6: Pagsasaayos ng `.env` Settings at CCTV IP

May dalawang (2) `.env` files na dapat suriin:

#### 1. Camera Gateway Configuration:
Buksan ang `camera-gateway\.env`:
```env
# IP Address ng inyong Tapo CCTV sa local router
CAMERA_IP=192.168.1.100

# MAC Address ng camera (opsyonal ngunit inirerekomenda para sa auto-discovery)
CAMERA_MAC=60-15-6F-20-4A-F0

CAMERA_RTSP_PORT=554
CAMERA_STREAM_PATH=/stream1

# Ang Camera Account na inilagay sa Tapo App (Settings -> Advanced -> Camera Account)
CAMERA_USERNAME=alpasfarm
CAMERA_PASSWORD=alpasfarm2005

# Koneksyon sa lokal na Web App
ALPASFARM_API_URL=http://localhost:5173
CAMERA_GATEWAY_TOKEN=aHXfCRgBkMXBn6v-pMGRZ5sGcFlMc1fscQQYcoFlQnO8eGgDqI67BwgtKRRtn53-
CAMERA_GATEWAY_MAX_FPS=8
CAMERA_GATEWAY_MAX_WIDTH=960
CAMERA_GATEWAY_JPEG_QUALITY=72
```

> **💡 Paano kunin ang Username at Password ng Tapo Camera:**
> 1. Buksan ang **Tapo App** sa iyong cellphone.
> 2. Pindutin ang inyong Camera -> pindutin ang **Settings (gear icon)** sa kanang itaas.
> 3. Pumunta sa **Advanced Settings** -> **Camera Account**.
> 4. Gumawa o tingnan ang inyong username (`alpasfarm`) at password (`alpasfarm2005`).
> 5. Ang IP Address ay makikita sa **Device Info** (hal. `192.168.1.100`).

> **⚡ Auto-Discovery Feature:**
> Kahit magbago ang IP address ng camera dahil sa DHCP ng router, may built-in auto-discovery ang system gamit ang ARP table at subnet scanning upang awtomatikong matagpuan at mai-save ang bagong IP.

#### 2. Root Web App Configuration:
Buksan ang `.env` sa root folder:
```env
# Local ML detector configuration
ML_BACKEND_URL=http://127.0.0.1:8000
ML_API_SECRET=alpasfarm-local-dev-secret
SPECIES_API_KEY=alpasfarm-local-dev-secret
ALLOW_ANY_OBJECT_AS_GOAT=false

# Supabase database connection
VITE_SUPABASE_URL=https://hhhagfydxhetspmudyrl.supabase.co
VITE_SUPABASE_ANON_KEY=...
```

---

### Hakbang 7: Pagpapatakbo ng Diagnostics at Tests
Bago simulan ang buong system, suriin kung maayos ang koneksyon ng camera at code integrity:

```powershell
# 1. Subukan ang koneksyon sa Tapo Camera:
cd C:\Users\admin\Downloads\Farm-main\Farm-main\camera-gateway
python gateway.py --diagnostics
```
*Dapat makita:*
- `ALPASFARM API: Connected`
- `Tapo camera network: Reachable`
- `Tapo video stream: Decoded`

```powershell
# 2. Subukan ang Unit Tests ng Gateway:
python -m unittest discover -s tests
# Resulta: Ran 36 tests ... OK

# 3. Subukan ang Automated Gate Domain Tests:
cd C:\Users\admin\Downloads\Farm-main\Farm-main
npm run test:gate
# Resulta: 28/28 tests passed!
```

---

## 4. 🚀 Hakbang-hakbang na Pagpapagana ng System

### Paraan A: One-Click / Terminal Launcher (`start.bat`)
Ito ang pinakamabilis at inirerekomendang paraan:

1. Buksan ang folder kung saan naroroon ang `start.bat`:
   * `C:\Users\admin\Downloads\Farm-main\start.bat` o
   * `C:\Users\admin\Downloads\Farm-main\Farm-main\start.bat`
2. **I-double-click ang `start.bat`** (o magbukas ng PowerShell at i-type ang `.\start.bat`).
3. Kusang magbubukas ang apat (4) na hiwalay na console windows:
   - 🟩 **ALPASFARM - ML Server:** Tumatakbo sa `http://127.0.0.1:8000`
   - 🟩 **ALPASFARM - Web App:** Tumatakbo sa `http://127.0.0.1:5173`
   - 🟩 **ALPASFARM - Camera Gateway:** Kumukuha ng video sa Tapo at nagpapatakbo ng tracker
   - 🟩 **ALPASFARM - Cloudflare Remote Access:** Nagbibigay ng internet link
4. Hihintayin ng launcher na sumagot ang Web App bago patakbuhin ang Camera Gateway at Cloudflare Tunnel. Kung hindi ito magsimula sa port 5173, tingnan ang Web App window at isara ang lumang Vite process bago muling patakbuhin ang `start.bat`.

---

### Paraan B: Mano-manong Pagpapatakbo sa Terminal (Manual CLI)
Kung nais mag-debug o patakbuhin ang bawat serbisyo sa kanya-kanyang terminal:

#### Window 1: FastAPI ML Server
```powershell
$env:PATH = "C:\Users\admin\AppData\Local\Programs\Python\Python311;" + $env:PATH
cd C:\Users\admin\Downloads\Farm-main\Farm-main\ml-server
$env:ALLOW_ANY_OBJECT_AS_GOAT = "false"
$env:SPECIES_API_KEY = "alpasfarm-local-dev-secret"
$env:ML_API_SECRET = "alpasfarm-local-dev-secret"
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

#### Window 2: Vite Web App
```powershell
$env:PATH = "C:\Program Files\nodejs;" + $env:PATH
cd C:\Users\admin\Downloads\Farm-main\Farm-main
npm run dev -- --host 0.0.0.0 --port 5173 --strictPort
```

#### Window 3: Tapo Camera Gateway
```powershell
$env:PATH = "C:\Users\admin\AppData\Local\Programs\Python\Python311;" + $env:PATH
cd C:\Users\admin\Downloads\Farm-main\Farm-main\camera-gateway
$env:ALLOW_ANY_OBJECT_AS_GOAT = "false"
$env:ALPASFARM_API_URL = "http://127.0.0.1:5173"
$env:CAMERA_PREVIEW_UPLOAD_FPS = "15"
$env:CAMERA_INFERENCE_FPS = "6"
python gateway.py
```
Hintaying sumagot ang Web App sa `http://127.0.0.1:5173/` bago simulan ang gateway para available na ang local camera API heartbeat.

#### Window 4: Cloudflare Remote Access Tunnel
```powershell
cd C:\Users\admin\Downloads\Farm-main\Farm-main
.\cloudflared.exe tunnel --url http://127.0.0.1:5173 --protocol http2 --edge-ip-version 4 --no-autoupdate --retries 10
```

---

### ⏹️ Paano Isara ang Lahat (`stop.bat`)
Kapag tapos ka nang mag-monitor:
1. I-double-click lamang ang **`stop.bat`** (o patakbuhin ang `.\stop.bat`).
2. Awtomatiko nitong papatayin ang lahat ng background processes (`node.exe`, `python.exe`, `cloudflared.exe`) at lilinisin ang file locks upang maiwasan ang port conflicts sa susunod na pag-start.

---

## 5. 🌐 Paano Buksan at Gamitin ang System

### A. Lokal na Pag-access (Sa Kompyuter)
Buksan ang Chrome o Edge browser at magtungo sa:
👉 **`http://localhost:5173`**

### B. Malayuang Pag-access (Sa Cellphone / Mobile Data)
1. Tingnan ang command window na may titulong: **`ALPASFARM - Cloudflare Remote Access`**.
2. Hanapin ang link na nagtatapos sa `.trycloudflare.com`, halimbawa:
   ```
   +--------------------------------------------------------------------------------------------+
   |  Your quick Tunnel has been created! Visit it at:                                          |
   |  https://decorative-cost-basketball-adequate.trycloudflare.com                            |
   +--------------------------------------------------------------------------------------------+
   ```
3. I-type o buksan ang link na ito sa browser ng iyong **cellphone**.
4. Maaari ka nang mag-login bilang **Farm Manager** (`joseph`).

---

### C. Paggamit ng "Camera sa Gate" (Livestock Monitoring)
1. Sa kaliwang navigation sidebar, pindutin ang **"Camera sa Gate"** (`/livestock-monitoring`).
2. **Pagsusuri ng Live Status:**
   - Makikita sa itaas ang badge: **`● LIVE`** at **`● Gateway ONLINE`**.
   - Makikita ang live stream mula sa Tapo C320WS na may malinaw na pulang **GATE** counting line sa gitna.
3. **Pagsusuri ng Smart Bounding Box Overlay:**
   - Kapag may kambing o tupa sa kulungan, lilitaw ang dilaw/berdeng kahon na may label:
     `Kambing · Nasa Kulungan · T-001`
   - Kapag papalapit at tumatawid sa pulang linya:
     `Kambing · Papasok sa Gate ↓ · T-001` o `Kambing · Palabas sa Gate ↑ · T-001`
4. **Pagsasaayos ng Direksyon ng Pagpasok:**
   - Sa ilalim ng video feed, makikita ang:
     `Direksyon ng pasok: Pababa = Pumasok (OUTSIDE Itaas ➜ INSIDE Ibaba)`
   - Kung ang camera mo ay nakatutok nang pabaligtad (hal. paakyat ang daan papasok sa kulungan), pindutin lamang ang:
     **`⇄ Baligtarin ang Direksyon`**
   - Agad na magiging: `Pataas = Pumasok (OUTSIDE Ibaba ➜ INSIDE Itaas)` nang real-time!

---

### D. Pagsasagawa ng Overnight Return Count
1. Sa kanang panel, pindutin ang **"Magsimula ng Bagong Bilangan"**.
2. Piliin ang counting period (hal. *12 hours*).
3. Kapag pumasok ang mga hayop sa kulungan lagpas sa gate line:
   - Awtomatikong mag-i-increment ang **`Pumasok`** at **`RETURNED / EXPECTED`** (halimbawa: `5 / 5` o `10 / 10`).
   - Ang bawat pagtawid ay naitatala nang permanente sa ilalim ng **Latest Crossings** kasama ang Tracking ID, oras, direksyon, at confidence score.
4. Kapag kumpleto na ang lahat ng inaasahang hayop, lilitaw ang **Completion Popup Notification** at mase-save ang talaan sa history.

---

## 6. 🛡️ Mga Tampok sa Katumpakan at Pagiging Maaasahan

Upang matiyak ang 100% maaasahang operasyon:
1. **Zero Phantom Detections sa Sahig:**
   May advanced geometric filter na sumusuri sa aspect ratio at sukat ng mga bagay. Ang mga bitak sa semento, expansion joints, o mga tubo ay awtomatikong binabale-wala kaya hindi ito magkakamaling i-detect bilang hayop.
2. **Instant Responsive Crossing Tracker:**
   Pinaliit ang hysteresis zone sa 0.03 at ginawang 1-hit confirmation pagka-cross ng linya na may displacement $\ge 4\%$. Kahit mabilis tumakbo ang hayop o mabilis idaan ang telepono habang sumusubok, hindi ito kailanman magmimintis.
3. **HTTP/2 Streaming na may Heartbeat:**
   Ang video stream patungong Cloudflare ay gumagamit ng HTTP/2 protocol na may boundary keep-alive comments bawat 2.5 segundo, kaya hindi ito kailanman magdidiskonekta o magpapakita ng `stream canceled by remote with error code 0`.
4. **Spatial Track Continuity:**
   Kung magkaroon man ng bahagyang motion blur at magbago ang tracking ID ng ByteTrack, awtomatikong nire-retrieve ng system ang origin side ng hayop upang hindi maputol ang bilang ng pagtawid.

---

## 7. 🔍 Paglutas sa mga Karaniwang Problema (Troubleshooting)

### 1. "Camera Offline — May aberya sa camera"
* **Suriin ang Koneksyon:** Siguraduhing nakasaksak ang camera sa kuryente at nakakonekta sa parehong Wi-Fi router ng laptop.
* **Suriin ang IP Address:** Kung nagbago ang IP ng camera, patakbuhin ang diagnostics para hanapin ito:
  ```powershell
  cd camera-gateway
  python gateway.py --diagnostics
  ```
* **Suriin ang Password:** Tiyaking tumutugma ang `CAMERA_USERNAME` at `CAMERA_PASSWORD` sa Camera Account na nasa Tapo App.

### 2. "A gateway camera worker is already running" (Lockfile Error)
* **Dahilan:** May naunang proseso ng `gateway.py` na hindi nasara nang maayos.
* **Solusyon:** Patakbuhin ang `stop.bat`. Awtomatiko nitong buburahin ang `camera-gateway\state\gateway-worker.lock`.

### 3. Hindi makilala ang `python` o `npm` sa Command Line
* **Solusyon:** Idagdag ang mga ito sa inyong PATH o gamitin ang `start.bat` kung saan awtomatikong naka-set ang:
  - `C:\Program Files\nodejs`
  - `C:\Users\admin\AppData\Local\Programs\Python\Python311`

### 4. Nabitin ang Cloudflare Tunnel Link
* Kung magbago ang koneksyon sa internet, isara ang window ng Cloudflare at patakbuhin muli:
  ```powershell
  .\cloudflared.exe tunnel --url http://127.0.0.1:5173 --protocol http2 --edge-ip-version 4 --no-autoupdate --retries 10
  ```
* Kung lumabas ang `Unable to reach the origin service`, tiyaking sumasagot ang `http://127.0.0.1:5173/` at walang ibang Vite process na gumagamit ng port 5173. Gumagamit ang launcher ng `--strictPort` at hindi nito sisimulan ang tunnel hangga't hindi handa ang Web App.
* Kung lumabas ang `Camera at ... unreachable` o `RTSP port scan found 0 host(s)`, tingnan ang kasalukuyang camera IP at MAC sa router/Tapo app, magtakda ng DHCP reservation, at itugma ang `CAMERA_IP` at `CAMERA_MAC` sa `camera-gateway\.env`. Tiyaking naka-enable ang Tapo Camera Account/RTSP at hindi naka-isolate ang Wi-Fi client. Patakbuhin ang `python gateway.py --diagnostics` mula sa `camera-gateway` folder para subukan ang API at RTSP reachability.

---

*Huling binago: Nobyembre 2026 | ALPASFARM Smart Livestock Management System*
