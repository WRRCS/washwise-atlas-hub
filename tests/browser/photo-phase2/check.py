import asyncio, base64, io, json, subprocess, sys, urllib.request
from pathlib import Path
from PIL import Image
from playwright.async_api import async_playwright, expect
ROOT = Path(__file__).parent
PORT = 8792
SERVER = f"http://127.0.0.1:{PORT}"
def srv(): return json.load(urllib.request.urlopen(SERVER + "/"))
def post(path): urllib.request.urlopen(urllib.request.Request(SERVER + path, method="POST", data=b""))
def config(**kw): post("/config?" + "&".join(f"{k}={json.dumps(v)}" for k, v in kw.items()))
async def until(cond, seconds, what):
    for _ in range(int(seconds * 5)):
        if cond(): return
        await asyncio.sleep(0.2)
    raise AssertionError(f"timed out: {what}: {srv() | {'order': None}}")
async def open_app(page):
    await page.goto("http://localhost:8080/auth", wait_until="domcontentloaded")
    await expect(page.get_by_role("button", name="Sign in", exact=True)).to_be_visible()
    await page.add_script_tag(content=(ROOT / "harness.js").read_text())
async def fresh(page, **cfg):
    await open_app(page)
    await page.evaluate("p2.cleanup()")
    post("/reset"); config(**({"freeze": 0, "drop_rate": 0, "offline": False, "throttle_bps": 0} | cfg))
async def main():
    server = subprocess.Popen([sys.executable, str(ROOT / "server.py"), str(PORT)])
    try:
        for _ in range(50):
            try: srv(); break
            except Exception: await asyncio.sleep(0.1)
        async with async_playwright() as p:
            browser = await p.chromium.launch(headless=True)
            page = await (await browser.new_context(viewport={"width": 390, "height": 844})).new_page()
            page.on("pageerror", lambda e: print("PAGEERROR:", e))

            # 1-3: queue sizes 25 / 75 / 150 across three cleanings, with dropped connections
            for n in (25, 75, 150):
                await fresh(page, drop_rate=0.08)
                for j in range(3): await page.evaluate(f"p2.seed(p2.A, 'job-{j}', {n // 3 + (1 if j < n % 3 else 0)}, 300000, 'q{n}-{j}')")
                q = await page.evaluate(f"p2.run('{SERVER}', {{signedIn:true, stallMs:3000}})")
                assert q == {"queued": n, "heldInMemory": 0}, q
                await until(lambda: srv()["stored"] == n and srv()["registered"] == n, 180, f"{n} photos")
                await page.wait_for_function("p2.left().then(l => l.a === 0)", timeout=30000)
                s, st = srv(), await page.evaluate("p2.status()")
                assert s["dup_registered"] == 0 and st["slotPeak"] <= 3 and st["peak"] <= 3, (s, st)
                print(f"PASS queue of {n}: all {n} uploaded once each ({s['dropped']} dropped connections retried), 0 left on the phone, at most {st['slotPeak']} sending at once")

            # 4: 300 photos, about 800 MB, 7 cleanings, a second cleaner on the same cleaning, everything going wrong
            await fresh(page)
            sizes = [43] * 6 + [42]
            for j, n in enumerate(sizes): await page.evaluate(f"p2.seed(p2.A, 'job-{j}', {n}, 2700000, 'big-{j}')")
            await page.evaluate("p2.seed(p2.B, 'job-0', 20, 2700000, 'other')")  # teammate on the same appointment
            config(freeze=2, drop_rate=0.08)
            q = await page.evaluate(f"p2.run('{SERVER}', {{signedIn:false, stallMs:3000, recent:['job-6']}})")
            assert q == {"queued": 300, "heldInMemory": 0}, q
            await page.wait_for_function("p2.status().by.failed === 300", timeout=60000)
            assert srv()["stored"] == 0 and await page.evaluate("p2.left()") == {"a": 300, "b": 20}
            print("PASS 800 MB / interrupted sign-in: nothing sent and nothing deleted while signed out (300 + 20 still on the phone, 0 images in memory)")
            await page.evaluate("p2.signIn(); p2.sendAllNow()")  # same cleaner back; Send All Now retries everything at once
            await until(lambda: srv()["stored"] >= 30, 120, "first uploads after sign-in")
            await page.wait_for_function("p2.status().stalls >= 2", timeout=60000)
            print(f"PASS frozen uploads: 2 frozen uploads cancelled after 3 s without progress; {srv()['stored']} others already through")
            config(offline=True)   # complete loss of connectivity
            await page.wait_for_function("(p2.status().by.failed ?? 0) >= 3", timeout=60000)
            mid = srv()["stored"]; await asyncio.sleep(3); assert srv()["stored"] == mid
            config(offline=False)
            await until(lambda: srv()["stored"] > mid + 25, 180, "recovery after outage")
            print(f"PASS outage: sending stopped at {mid} with no connection and resumed by itself when it returned")
            before = srv()["stored"]
            await open_app(page)   # app closed mid-upload and reopened
            assert (await page.evaluate("p2.left()"))["a"] >= 300 - before - 3
            await page.evaluate(f"p2.run('{SERVER}', {{signedIn:true, stallMs:3000, recent:['job-6']}})")
            await until(lambda: srv()["stored"] == 300 and srv()["registered"] == 300, 420, "all 300")
            await page.wait_for_function("p2.left().then(l => l.a === 0)", timeout=60000)
            s, st, left = srv(), await page.evaluate("p2.status()"), await page.evaluate("p2.left()")
            assert left == {"a": 0, "b": 20}, left
            # A confirmation cut off by the app restart is asked again; the service answers with the same single record (no second copy).
            assert s["registered"] == 300 and s["dup_registered"] <= 3 and all(x.startswith("sim2-cleaner-a:") for x in s["scopes"]) and st["wrongOwner"] == 0, s | {"order": None}
            assert st["peak"] <= 3 and st["slotPeak"] <= 3, st
            total_mb = sum(sizes) * 2.7
            print(f"PASS 800 MB: all 300 photos ({total_mb:.0f} MB, 7 cleanings) stored exactly once ({s['dup_registered']} confirmation repeated after the restart, answered with the same record) after sign-out, 2 frozen uploads, {s['dropped']} dropped connections, an outage and an app restart; the teammate's 20 photos on the same cleaning were never read, sent or deleted; at most {st['peak']} photos in memory")

            # 5: weak cellular -> Wi-Fi -> weak again (measured speed, no browser network information)
            await fresh(page, throttle_bps=25000)
            await page.evaluate("p2.seed(p2.A, 'job-0', 60, 300000, 'pace')")
            await page.evaluate(f"p2.run('{SERVER}', {{signedIn:true, stallMs:20000}})")
            await page.wait_for_function("p2.pace() === 1", timeout=120000)
            slow_done = srv()["stored"]
            config(throttle_bps=0)  # walked into Wi-Fi
            await page.wait_for_function("p2.pace() === 3", timeout=120000)
            fast_at = srv()["stored"]
            config(throttle_bps=25000)  # back on weak cellular
            await page.wait_for_function("p2.pace() === 1", timeout=120000)
            config(throttle_bps=0)
            await until(lambda: srv()["registered"] == 60, 240, "pace run")
            assert srv()["dup_registered"] == 0
            print(f"PASS weak signal / Wi-Fi switch: slow uploads dropped sending to 1 at a time (after {slow_done} photos), Wi-Fi raised it to 3 (by photo {fast_at}), weak signal dropped it to 1 again; all 60 uploaded once")

            # 6: today's cleaning first, older photos never starved
            await fresh(page)
            await page.evaluate("p2.seed(p2.A, 'old-job', 40, 60000, 'old')")
            await page.evaluate("p2.seed(p2.A, 'today-job', 40, 60000, 'new')")
            await page.evaluate(f"p2.run('{SERVER}', {{signedIn:true, stallMs:5000, recent:['today-job']}})")
            await until(lambda: srv()["registered"] == 80, 120, "priority run")
            order = srv()["order"]
            last_new = max(i for i, x in enumerate(order) if x.startswith("new"))
            old_before = sum(1 for x in order[:last_new] if x.startswith("old"))
            first20 = sum(1 for x in order[:20] if x.startswith("new"))
            assert first20 >= 12 and 8 <= old_before < 40, (first20, old_before)
            print(f"PASS priority: {first20} of the first 20 uploads were today's photos, and {old_before} older photos were also sent before today's finished (never starved)")

            # 7: shrinking
            await fresh(page)
            r = await page.evaluate("p2.shrinkCameraPhoto()")
            assert r["originalUntouched"] and r["type"] == "image/jpeg" and (r["w"], r["h"]) == (2048, 1536) and r["after"] < 0.6 * r["before"], r
            print(f"PASS shrinking: a {r['before']/1e6:.1f} MB 12-megapixel picture was sent as {r['after']/1e6:.2f} MB at {r['w']}x{r['h']}; the original was not changed")
            r = await page.evaluate("p2.shrinkUnreadable()")
            assert r["sameFile"] and r["status"]["enabled"], r
            print("PASS failed shrinking: a picture the browser cannot open is uploaded as the original file, and shrinking stays on for the next photo")
            img = Image.new("RGB", (4032, 3024)); px = img.load()
            import random; random.seed(3)
            for _ in range(250000):
                x, y = random.randrange(4000), random.randrange(3000); c = (random.randrange(256), random.randrange(256), random.randrange(256))
                for dx in range(12): px[x + dx, y] = c
            # Stored sideways with "rotate 90 degrees" in the file's details (orientation 6), as phones do for portrait shots.
            for x in range(0, 200):
                for y in range(2824, 3024): px[x, y] = (255, 0, 0)   # becomes the top-left corner once upright
            buf = io.BytesIO(); exif = Image.Exif(); exif[0x0112] = 6; img.save(buf, "JPEG", quality=95, exif=exif)
            r = await page.evaluate("b => p2.shrinkRotated(b)", base64.b64encode(buf.getvalue()).decode())
            assert (r["w"], r["h"]) == (1536, 2048) and r["topLeft"][0] > 180 and r["topLeft"][1] < 90, r
            print(f"PASS orientation: a portrait photo stored sideways ({r['before']/1e6:.1f} MB) is sent upright at {r['w']}x{r['h']} ({r['after']/1e6:.2f} MB)")

            # 8: keep-screen-awake
            r = await page.evaluate("p2.wake()")
            assert r["finished"] == "idle" and r["switchedOffByCleaner"] == "off" and r["refusedByPhone"] == "denied" and r["notSupported"] == "unsupported", r
            assert r["uploading"] in ("active", "denied") and r["resumed"] == r["uploading"], r
            print(f"PASS screen-awake: while uploading = {r['uploading']}, after finishing = released, resumed = {r['resumed']}, cleaner switch off = released, phone refuses = keep-open message, not supported = keep-open message")
            await page.evaluate("p2.cleanup()")
            await browser.close()
    finally:
        server.kill()
asyncio.run(main())
