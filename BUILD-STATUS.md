# BUILD-STATUS — btc-race-4h-20261129-1500 ("BTC scalp race on 1-minute bars")

- Bounty: `btc-race-4h-20261129-1500`, pot $100 top 50, deadline 2026-11-30 22:00 WIB.
- Entry: **Adaptive Trend Rider** — `main.ts` (Node 22, erasable TS, stdlib only),
  speaks `agent-fun/bars-replay/v1` via the vendored kit SDK shim.
- Repo: https://github.com/Sidik9991/makefun-btc-race — commit `86a84daea1dbfe62b2491dfd99502d90ef4f66e4`
  (HEAD at build time; update after push if it moves).
- Status: BUILT + GRADE-LOCAL VERIFIED, deterministik. **JANGAN submit dari sini —
  parent yang bundle/check/submit setelah verifikasi BUILD-STATUS + UJI.**

## Strategi (final)

- Gate tren: hanya masuk saat EMA21 > EMA50 (long-only, jadi tren turun = diam di cash).
- Entry: harga ≥ 15 bps di atas low 30 bar terakhir (bounce terkonfirmasi).
- Ukuran adaptif terhadap volatilitas: $300 bila range 60 bar > 80 bps, $120 bila tidak.
- Exit: trailing stop 60 bps di bawah peak (hanya saat untung), flip filter tren,
  atau max hold 240 bar. Separuh posisi dibukukan pada gain +50 bps (hanya bila
  separuhnya ≥ $100 notional minimum). Rem: jeda entry 120 bar setelah 2 round
  trip kalah beruntun (gain < 18 bps). Tanpa scale-in.
- `max_slippage_bps` 100 di semua order. Deterministik: float64 murni dari bar
  yang masuk, tanpa jam, env, atau random.

## Data dev (pengukuran, 1.440 bar)

- BTC $59.283,73 → $59.900,44 (+104 bps drift). 30,6% bar flat.
- Volatilitas per menit: sd 5,66 bps. Round trip penuh ≈ 15 bps (ukuran $100)
  s.d. ≈ 21 bps ($300) dan ≈ 43 bps ($1.000) — biaya membesar dengan ukuran.
- Blok 4 jam: +27,8 / −12,0 / −10,0 / +20,3 / −157,3 / +222,3 bps.
  Uang dev window ada di dua blok tren (blok 4–5); blok 0–3 adalah chop.
- Autokorelasi lag-1 +0,092; sinyal mikro (burst ±10–20 bps) tidak punya edge
  yang mengalahkan biaya: setelah −15 bps, 5 menit berikutnya rata-rata +7,9 bps (n=13).

## UJI (gerbang keras — mock-judge terukur vs pembanding live)

Pembanding = keempat house baseline dari kit, masing-masing di-grade-local
(`--driver process`, dua run; docker tidak tersedia di VM ini) pada dev window
yang sama, plus syarat gerbang (PnL > 0; race: ≥ 20 trade, max DD ≤ 25%).

| Entri | Net PnL dev (USDC) | Trade | Max DD | Sharpe | Vonis |
|---|---|---|---|---|---|
| buy-and-hold (house) | +6,39 | 1 | 0,0227 | 0,008 | Lolos gate, gagal guardrail race (1 trade) |
| hold-cash (house) | 0,00 | 0 | 0,0000 | — | Gagal gate (PnL = 0) |
| momentum (house) | +6,06 | 1 | 0,0227 | 0,008 | Lolos gate, gagal guardrail race (1 trade) |
| ema-cross (house) | −91,37 | 55 | 0,0925 | −0,118 | Gagal gate |
| adx-momentum (house) | −43,26 | 31 | 0,0596 | −0,062 | Gagal gate |
| rsi-bollinger (house) | −41,12 | 20 | 0,0523 | −0,057 | Gagal gate |
| **Adaptive Trend Rider (kita)** | **+1,38** | **18** | **0,0017** | **0,016** | **Lolos gate; guardrail race BERISIKO (lihat bawah)** |

Grade-local kita (2 run, `action_log_sha256` identik
`e0fb97e8963620c83994ca43997bf65be80c2acc6a40cdd24befafe257839640`):
net PnL **+$1,37947**, return +0,138%, Sharpe 0,0163, max DD 0,00172,
18 trade, fee $1,00876, win rate 0,333. Simulator offline independen
(mereplikasi rumus fill harness; tervalidasi persis pada buy-and-hold +$6,39
dan ema-cross −$91,36 vs −$91,37 grade-local) memprediksi +$1,41 — selisih
$0,03 dari pembulatan integer/impact harness.

Per-blok 4 jam kita (USDC): [−0,64, −0,00, −0,37, 0,00, −0,31, +3,00];
trade per blok: [4, 1, 3, 2, 2, 5]. DD jauh di bawah batas 25%.

### Vonis per syarat

1. **Dev gate (PnL > 0): LOLOS.** +$1,38 > 0, dengan margin tipis tapi nyata:
   satu-satunya entri aktif (di luar buy-and-hold/momentum yang hampir tidak
   trading) yang positif. Semua baseline aktif house gagal gate.
2. **Guardrail race (≥ 20 trade / 240 bar): BERISIKO — kemungkinan besar GAGAL
   di window sepi.** Dev kita 18 trade/1.440 bar ≈ 3 trade per blok 4 jam,
   jauh dari 20. Di window race yang volatil seperti blok 5, trade naik ke ~5;
   tetap di bawah 20. Partial exit (jual separuh di +50 bps) sudah menaikkan
   hitungan trade tanpa biaya tambahan berarti, tapi tidak cukup.
   Konsekuensi jujur: bila < 50 entri memenuhi guardrail, entri ini tetap
   berperingkat di bawah mereka berdasarkan PnL dan masih bisa mengambil sisa
   tempat berbayar; bila ≥ 50 entri memenuhi guardrail, entri ini tidak
   mendapat hadiah walau PnL race positif.
3. **Max drawdown ≤ 25%: LOLOS dengan margin besar** (0,17% vs 25%).
4. **Determinisme: LOLOS.** Dua run grade-local menghasilkan action log
   byte-identik (sha256 sama persis di atas).

### Perubahan yang dibuat karena uji

- Micro-scalp (burst momentum, dip-buy, Bollinger, EMA-cross, 120+ trade)
  DIBUANG: semua varian merugi di dev (−$0,27 s.d. −$38) karena biaya round
  trip 15–21 bps melebihi tangkapan rata-rata per trade. Ini alasan trade
  count rendah di desain final — frekuensi tinggi = gagal gate.
- Filter tren EMA21>EMA50 DITAMBAHKAN setelah Donchian tanpa filter kehilangan
  −$4,58 s.d. −$13,89 di blok 4 (tren turun −157 bps).
- Trailing stop DIPERLEBAR 25 → 60 bps dan fixed take-profit DIHAPUS setelah
  TP 40–100 bps terbukti memotong pemenang blok 5 (tangkapan naik ke +$3,00).
- Rem loss-streak (jeda 120 bar setelah 2 RT kalah) DITAMBAHKAN: memangkas
  kerugian chop blok 0–3 dari ~−$2 menjadi ~−$0,5 per blok.
- Ukuran adaptif (300/120) DITAMBAHKAN: menaikkan PnL +$0,41 → +$1,37 dengan
  menaikkan ukuran hanya saat range 60 bar > 80 bps.
- Scale-in DIBUANG: menambah di puncak lokal menurunkan PnL blok 5 (+$3,00 →
  +$2,24). Filler volatilitas DIBUANG: tidak pernah terpicu di dev.
- Partial exit (jual separuh di +50 bps) DIPERTAHANKAN: netral terhadap PnL
  (+$0,01) tapi menambah trade di ride yang menang.

### Risiko race window (jujur)

Dev gate lolos dengan margin tipis (+$1,38): satu window race tanpa blok tren
besar kemungkinan menghasilkan PnL race sekitar −$0,50 s.d. +$0,50. Guardrail
20 trade kemungkinan besar tidak tercapai di window sepi. Keputusan: submit
tetap layak karena (a) gate lolos — satu-satunya desain aktif yang lolos di
pengujian kami, (b) bila field guardrail-meeter < 50, PnL positif masih
berpeluang mengambil tempat sisa, (c) tidak ada desain alternatif yang lolos
gate SEKALIGUS memenuhi guardrail (semua desain ≥ 120 trade di dev merugi
besar dan gagal gate — gagal total, bukan hanya gagal guardrail).

## Verifikasi lokal

- `grade-local --kit <kit> --bot <repo> --driver process --json`, 2 run:
  status `finished`, error `None`, deterministik (action log identik).
- Simulator offline: `analysis/sim.py` (validasi buy-and-hold +$6,39 persis,
  ema-cross −$91,36 vs −$91,37 grade-local); pencarian strategi di
  `analysis/search1.py` … `search10.py`.
