# figurine-design

Web รับรูปเก่า (เต็มตัว + หน้าตรง + หลายมุมถ้ามี) แล้วได้ไฟล์ STL ฟิกเกอร์พร้อมพิมพ์ FDM PLA (เริ่ม 10 cm ปรับได้)

- Spec: `docs/superpowers/specs/2026-12-03-photo-to-figurine-design.md`
- Plan: `docs/superpowers/plans/2026-12-03-photo-to-figurine.md`
- แชทรับหลายข้อความต่อเนื่องได้ และรันงานทีละงานตามคิว (ส่งคิวถัดไปได้ระหว่างที่งานก่อนหน้ากำลังทำ)
- หน้าแชทมีหลายเซสชั่นได้ (sidebar ซ้าย: สร้าง/สลับ/ลบ) เก็บฝั่งเซิร์ฟเวอร์ที่ `data/chats/<id>.json` แยกตามชื่อโปรไฟล์ที่เลือกเองใน sidebar (`owner` — เห็นเฉพาะเซสชั่นของโปรไฟล์นั้น ไม่ใช่ระบบล็อกอิน/ความปลอดภัย)

## เข้าจากมือถือด้วย Cloudflare Tunnel

ใช้ `cloudflared` บนเครื่อง Windows นี้เพื่อส่งลิงก์สาธารณะไปยังเว็บเซิร์ฟเวอร์เดิมที่ `http://localhost:3000` (หน้าแชทอยู่ที่ `/chat` หรือเปิดอัตโนมัติบนจอแคบ) ทุกขั้นตอนสร้างภาพ/โมเดลยังเกิดขึ้นบนเครื่องนี้ด้วยการ์ด Intel Arc — Cloudflare เป็นเพียงตัวส่งต่อ (tunnel) ไม่ได้รันโมเดล ไม่มีการอัปโหลดโมเดลขึ้นคลาวด์ และไม่ใช้ API แบบเสียเงิน

> **คำเตือน: ใครได้ลิงก์ก็กดสร้างภาพ/สร้างโมเดลและดาวน์โหลดไฟล์ได้ทั้งหมด** — ไม่ได้เปิด Cloudflare Access และไม่มีรหัสผ่านแอป เพราะตกลงให้เปิดสาธารณะ (open by design)  Anyone with the link can trigger generation, downloads, read /api/logs* (prompts and error details), and call `/api/models/delete` — that endpoint permanently deletes installed model files and their HF cache. อย่าแชร์ลิงก์ถ้าไม่ต้องการให้คนอื่นใช้เครื่องนี้

ข้อกำหนดก่อนเริ่ม:

- เครื่องต้องเปิดอยู่ตลอดเวลาที่ใช้งาน (อย่าให้หลับ/ปิดเครื่อง) และต้องรัน `npm start` ฟังอยู่ที่ `http://localhost:3000`
- `figurine.example.com` เป็น **hostname ตัวอย่าง (placeholder)** แทนที่ด้วยโดเมนจริงของคุณใน config, DNS และลิงก์ที่แชร์

### 1. ติดตั้ง cloudflared บน Windows

```powershell
winget install --id Cloudflare.cloudflared
cloudflared --version
```

(หรือดาวน์โหลดตัวติดตั้งจาก <https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/> แล้วเพิ่ม `cloudflared.exe` ให้อยู่ใน PATH)

### 2. ล็อกอินและสร้าง tunnel

```powershell
cloudflared tunnel login
cloudflared tunnel create figurine
```

คำสั่งสร้าง tunnel จะพิมพ์ **Tunnel ID (UUID)** ออกมา และสร้างไฟล์ credential ไว้ที่ `%USERPROFILE%\.cloudflared\<TUNNEL-UUID>.json` — เก็บ UUID นี้ไว้ใช้ในขั้นต่อไป

### 3. ตั้งค่า config

สร้าง `%USERPROFILE%\.cloudflared\config.yml` (แทนที่ UUID และชื่อผู้ใช้ด้วยค่าจริง):

```yaml
tunnel: <TUNNEL-UUID>
credentials-file: C:\Users\<ชื่อผู้ใช้>\.cloudflared\<TUNNEL-UUID>.json
ingress:
  - hostname: figurine.example.com
    service: http://localhost:3000
  - service: http_status:404
```

hostname ชี้ไปที่ `service: http://localhost:3000` เท่านั้น — ไม่ต้องเปลี่ยนพอร์ตของแอป

### 4. ตั้ง DNS CNAME

ใน Cloudflare DNS ของโดเมน เพิ่ม record:

| Type  | Name      | Target                          | Proxy status |
| ----- | --------- | ------------------------------- | ------------ |
| CNAME | `figurine` | `<TUNNEL-UUID>.cfargotunnel.com` | Proxied      |

(ใช้ชื่อเต็ม `figurine.example.com` แทนได้หากต้องการ) หรือให้คำสั่งทำแทน:

```powershell
cloudflared tunnel route dns figurine figurine.example.com
```

### 5. รัน tunnel และติดตั้งเป็น Windows service

รันครั้งแรกเพื่อทดสอบ:

```powershell
cloudflared tunnel run figurine
```

จากนั้นเปิด PowerShell **แบบ Run as Administrator** — Windows service รันภายใต้บัญชี Local System ซึ่ง `%USERPROFILE%` คือ `C:\Windows\System32\config\systemprofile` ไม่ใช่โฟลเดอร์ของผู้ใช้ที่รัน `cloudflared tunnel login` ดังนั้นต้องก็อป `config.yml` และไฟล์ credential JSON ไปยังโฟลเดอร์ของ service แล้วระบุ config ให้ service ใช้ชัดเจน (แทนที่ `<TUNNEL-UUID>` กับ `<ชื่อผู้ใช้>` ด้วยค่าจริงก่อนรัน):

```powershell
$svcDir = "C:\Windows\System32\config\systemprofile\.cloudflared"
New-Item -ItemType Directory -Force -Path $svcDir | Out-Null
Copy-Item "$env:USERPROFILE\.cloudflared\config.yml" "$svcDir\config.yml" -Force
Copy-Item "$env:USERPROFILE\.cloudflared\<TUNNEL-UUID>.json" "$svcDir\<TUNNEL-UUID>.json" -Force
$cfg = "$svcDir\config.yml"
(Get-Content $cfg).Replace("C:\Users\<ชื่อผู้ใช้>\.cloudflared\<TUNNEL-UUID>.json", "$svcDir\<TUNNEL-UUID>.json") | Set-Content $cfg -Encoding utf8
cloudflared service install
$exe = (Get-Command cloudflared).Source
Set-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Services\Cloudflared" -Name ImagePath -Value "`"$exe`" --config `"$cfg`" tunnel run"
Start-Service cloudflared
sc query cloudflared
cloudflared service uninstall
```

service จะอ่าน `config.yml` ในโฟลเดอร์ Local System ที่มี `--config` ระบุไว้ใน `ImagePath` (ตรวจด้วย `Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Services\Cloudflared"`) ไม่ใช่ config ในโปรไฟล์ผู้ใช้ หลังติดตั้งให้เปิด `https://figurine.example.com/chat` จากมือถือเพื่อทดสอบ ถ้าไม่ติด ให้เช็กว่า `npm start` ยังรันอยู่, เครื่องยังเปิดอยู่, DNS เป็น Proxied และ UUID ใน config ตรงกับ tunnel

**จำไว้:** เนื่องจากไม่มีการเข้าสู่ระบบ ใครที่มีลิงก์สาธารณะก็สามารถสั่งสร้างและดาวน์โหลดได้ — ใช้กับคนที่เชื่อใจเท่านั้น
