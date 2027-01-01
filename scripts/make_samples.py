#!/usr/bin/env python3
"""Render 6 fictional payment-screen screenshots (3 clean + 3 messy) for LeakCheck samples.
All data is invented; no real wallet, person, or funds. Ground truth is
written next to the images and used only for scoring extraction afterwards.
"""
import json
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parent.parent / "public" / "samples"
OUT.mkdir(parents=True, exist_ok=True)
SANS = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"

W, H = 1280, 800
BG, CARD, INK, MUTED, ACCENT = (18, 22, 33), (28, 34, 50), (235, 240, 250), (150, 162, 185), (46, 204, 160)

def font(path, size):
    return ImageFont.truetype(path, size)

def screen(title, rows, button="Confirm private payment"):
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([240, 70, 1040, 730], radius=24, fill=CARD)
    d.text((300, 115), title, font=font(BOLD, 40), fill=INK)
    d.text((300, 170), "AnomaPay shielded pool  ·  BNB Chain", font=font(SANS, 24), fill=MUTED)
    y = 240
    for label, value, mono in rows:
        d.text((300, y), label, font=font(SANS, 24), fill=MUTED)
        size = 30 if not mono else (27 if len(value) <= 34 else 21)
        d.text((300, y + 36), value, font=font(MONO if mono else SANS, size), fill=INK)
        y += 105
    d.rounded_rectangle([300, y + 6, 980, y + 76], radius=14, fill=ACCENT)
    tw = d.textlength(button, font=font(BOLD, 28))
    d.text(((W - tw) / 2, y + 24), button, font=font(BOLD, 28), fill=(8, 30, 22))
    return img

CASES = {
    "sample-clean": {
        "img": screen("Send privately", [
            ("Amount", "100 USDT", False),
            ("Recipient Pay Address", "7xK9mP2q ... f3Qa8Z (shielded)", True),
            ("Note", "thanks", False),
        ]),
        "truth": {"amount": "100", "token": "USDT", "evm": None, "email": None,
                  "note": "thanks", "expected_verdict": "GO"},
    },
    "sample-leaky-note": {
        "img": screen("Send privately", [
            ("Amount", "137.42 USDT", False),
            ("Recipient Pay Address", "9dR4tW8n ... k2Lm5B (shielded)", True),
            ("Note", "invoice INV-2027-0042 budi.santoso@example.com", True),
        ]),
        "truth": {"amount": "137.42", "token": "USDT", "evm": None,
                  "email": "budi.santoso@example.com",
                  "note": "invoice INV-2027-0042 budi.santoso@example.com",
                  "expected_verdict": "STOP"},
    },
    "sample-public-address": {
        "img": screen("Send payment", [
            ("Amount", "250 USDT", False),
            ("Recipient address", "0x742d35Cc6634C0532925a3b844Bc454e4438f44e", True),
            ("Note", "rent January", False),
        ], button="Confirm payment"),
        "truth": {"amount": "250", "token": "USDT",
                  "evm": "0x742d35Cc6634C0532925a3b844Bc454e4438f44e",
                  "email": None, "note": "rent January", "expected_verdict": "STOP"},
    },
}


# --- Messy third-party-style samples (red-team round 2) ---------------------
# Deliberately cluttered: small fonts, explorer/chat/wallet layouts, noise.
# All data invented. Ground truth below; extraction misses are reported as-is.
import random
from PIL import ImageFilter

def speckle(img, n=900, seed=7):
    rnd = random.Random(seed)
    d = ImageDraw.Draw(img)
    for _ in range(n):
        x, y = rnd.randrange(img.width), rnd.randrange(img.height)
        g = rnd.randrange(90, 200)
        d.point((x, y), fill=(g, g, g))
    return img

def bscscan_like():
    img = Image.new("RGB", (W, H), (247, 248, 250))
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, 64], fill=(18, 24, 38))
    d.text((32, 20), "BscScan-like explorer  ·  fictional sample", font=font(BOLD, 22), fill=(240, 185, 11))
    d.text((32, 84), "Transaction Details", font=font(BOLD, 26), fill=(30, 34, 44))
    rows = [
        ("Transaction Hash:", "0x9f2c41aa07b3d5e6f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f7"),
        ("Status:", "Success  ·  128 block confirmations"),
        ("Block:", "47291038  ·  14 secs ago"),
        ("Timestamp:", "Jan-01-2027 09:41:22 AM UTC"),
        ("From:", "0x8ba1f109551bD432803012645Hac136c22C177e9".replace("H", "a")),
        ("To:", "0x742d35Cc6634C0532925a3b844Bc454e4438f44e"),
        ("Value:", "1,250.50 USDT  ($1,249.87)"),
        ("Transaction Fee:", "0.00042 BNB  ($0.29)"),
        ("Gas Price:", "3.1 Gwei"),
        ("Nonce:", "184  ·  Position In Block 92"),
    ]
    y = 140
    for label, value in rows:
        d.text((48, y), label, font=font(SANS, 19), fill=(110, 118, 135))
        d.text((330, y), value, font=font(MONO, 18), fill=(30, 34, 44))
        d.line([48, y + 34, W - 48, y + 34], fill=(222, 226, 233))
        y += 52
    d.text((48, y + 16), "More Details  ·  Input Data  ·  Logs  ·  State", font=font(SANS, 18), fill=(110, 118, 135))
    return speckle(img.filter(ImageFilter.GaussianBlur(0.6)), seed=11)

def chat_share():
    img = Image.new("RGB", (W, H), (14, 17, 23))
    d = ImageDraw.Draw(img)
    d.rectangle([340, 0, 940, H], fill=(23, 33, 43))
    d.text((380, 28), "Budi (fictional)  ·  online", font=font(BOLD, 22), fill=(235, 240, 250))
    bubbles = [
        ("hey, sent it just now", 110, False),
        ("75 USDC for the design work", 180, True),
        ("note: call me +62 812-3456-7890", 250, True),
        ("screenshot attached, check pls", 330, False),
        ("ok received, thanks!", 410, False),
    ]
    for text, y, mine in bubbles:
        x0 = 560 if mine else 380
        x1 = 900 if mine else 720
        d.rounded_rectangle([x0, y, x1, y + 56], radius=14,
                            fill=(38, 84, 62) if mine else (35, 46, 60))
        d.text((x0 + 18, y + 16), text, font=font(SANS, 21), fill=(235, 240, 250))
        d.text((x1 - 64, y + 62), "09:41", font=font(SANS, 14), fill=(130, 140, 160))
    d.rounded_rectangle([380, 700, 900, 752], radius=24, fill=(35, 46, 60))
    d.text((404, 714), "Message", font=font(SANS, 20), fill=(130, 140, 160))
    return speckle(img.rotate(0.4, resample=Image.BILINEAR, fillcolor=(14, 17, 23)), seed=13)

def wallet_confirm():
    img = Image.new("RGB", (W, H), (10, 12, 18))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([390, 60, 890, 740], radius=20, fill=(24, 28, 40))
    d.text((430, 96), "Confirm transaction", font=font(BOLD, 26), fill=INK)
    d.text((430, 140), "wallet-like  ·  fictional sample  ·  BNB Chain", font=font(SANS, 17), fill=MUTED)
    rows = [
        ("Amount", "0.485 BNB"),
        ("≈ USD value", "$612.40"),
        ("Recipient Pay Address", "7xK9mP2q ... f3Qa8Z (shielded)"),
        ("Memo", "memo: PO-8841 supplier payment"),
        ("Network fee", "included"),
        ("Privacy", "shielded pool"),
    ]
    y = 210
    for label, value in rows:
        d.text((430, y), label, font=font(SANS, 18), fill=MUTED)
        d.text((430, y + 28), value, font=font(MONO if "Pay" in label else SANS, 21), fill=INK)
        y += 74
    d.rounded_rectangle([430, y + 8, 850, y + 66], radius=12, fill=ACCENT)
    d.text((560, y + 24), "Confirm", font=font(BOLD, 24), fill=(8, 30, 22))
    return speckle(img.filter(ImageFilter.GaussianBlur(0.5)), seed=17)

CASES.update({
    "sample-bscscan-like": {
        "img": bscscan_like(),
        "truth": {"amount": None, "token": None,
                  "evm": "0x8ba1f109551bD432803012645aac136c22C177e9",
                  "email": None, "note": "", "expected_verdict": "STOP"},
    },
    "sample-chat-share": {
        "img": chat_share(),
        "truth": {"amount": "75", "token": "USDC", "evm": None,
                  "email": None, "note": "call me +62 812-3456-7890",
                  "expected_verdict": "CAUTION"},
    },
    "sample-wallet-confirm": {
        "img": wallet_confirm(),
        "truth": {"amount": "0.485", "token": "BNB", "evm": None,
                  "email": None, "note": "PO-8841 supplier payment",
                  "expected_verdict": "CAUTION"},
    },
})

truth = {}
for name, case in CASES.items():
    case["img"].save(OUT / f"{name}.png")
    truth[name] = case["truth"]
    print("wrote", name)
(OUT / "ground_truth.json").write_text(json.dumps(truth, indent=2))
print("ground truth:", OUT / "ground_truth.json")
