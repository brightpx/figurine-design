# worker

Local-only mesh pipeline. No network, no GPU, no Blender.

## Setup

```sh
pip install -r worker/requirements.txt
```

Needs `trimesh` + `numpy` only.

## Usage

```sh
python worker/make_figurine.py --mock --height 10 --out data/out.stl
python worker/make_figurine.py --mock --multi-test --height 10 --out data/out.stl
python worker/make_figurine.py --mock --engine cpu-free --height 10 --out data/out.stl
python worker/make_figurine.py --mock --engine online --consent-online --height 10 --out data/out.stl
```

Options: `--input <data/<jobId>/ dir>` (optional for `--mock`),
`--height <cm>` (5–30, default 10, includes base),
`--engine mock|cpu-free|online` (default mock; `cpu-free` = local
TripoSR/SF3D stub, weights once, timeout 20min; `online` needs
`--consent-online` per job or the run exits 2).

Output is a watertight STL, total height = `--height`, on a round base
min 3 mm thick.

## Known limitation: no auto-runner (queue stays `queued`)

API (`POST /api/jobs`) only creates the job record in `queued` state —
there is no background worker yet. You must run the worker manually
per job (P1 follow-up: full auto-runner):

```sh
# <jobId> จาก response ของ POST /api/jobs (หรือดูใน data/<jobId>/job.json)
python worker/make_figurine.py --mock --height 10 --input data/<jobId>/ --out data/<jobId>/model.stl
```

ข้อจำกัดที่รู้แล้ว: งานจะค้างสถานะ `queued` จนกว่าจะรันคำสั่งข้างต้นเอง —
อัปโหลดแล้วรัน `python worker/make_figurine.py --mock` เองทุกครั้ง
(หน้าเว็บก็มีข้อความเตือนไว้แล้ว) จนกว่า P1 auto-runner จะมาแทน.
