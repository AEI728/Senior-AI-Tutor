import { test, expect } from "@playwright/test";

test("语音放大字号真正更新并保存，到上限仍正常回复", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("xiaoban-font-level", "0");
    Object.defineProperty(speechSynthesis, "speak", { value: (s: SpeechSynthesisUtterance) => s.onend?.(new Event("end") as SpeechSynthesisEvent) });
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext(); await audio.resume();
      const source = audio.createOscillator(), volume = audio.createGain(), out = audio.createMediaStreamDestination();
      volume.gain.value = 0.1; source.connect(volume).connect(out); source.start();
      const track = out.stream.getAudioTracks()[0], stop = track.stop.bind(track);
      track.stop = () => { stop(); void audio.close(); };
      return out.stream;
    };
  });
  await page.route("**/api/v1/me", async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), audio_provider: "test" } });
  });
  let phrase = "把字体放大";
  await page.route("**/api/v1/audio/transcriptions", route => route.fulfill({ json: { text: phrase } }));
  await page.route("**/api/v1/audio/speech", route => route.fulfill({ status: 503, json: {} }));
  await page.goto("/");
  const mic = page.getByRole("button", { name: "小伴语音助手" });
  for (const level of [1, 2, 3, 4, 4]) {
    await mic.hover(); await page.mouse.down();
    await page.waitForFunction(() => {
      const report = JSON.parse(sessionStorage.getItem("xiaoban-audio-report-assistant") || "{}");
      return report.phase === "recording" && report.samples > 16000;
    });
    await page.mouse.up();
    await expect(page.locator(".app")).toHaveAttribute("data-font-level", String(level));
    await page.waitForFunction(() => JSON.parse(sessionStorage.getItem("xiaoban-audio-report-assistant") || "{}").phase === "done");
    await expect(mic).toBeEnabled();
    expect(await page.evaluate(() => localStorage.getItem("xiaoban-font-level"))).toBe(String(level));
  }
  for (const [text, level] of [["字号调整到100", 0], ["字号设为120%", 2], ["字号设为一百", 0]] as const) {
    phrase = text;
    await mic.hover(); await page.mouse.down();
    await page.waitForFunction(() => {
      const report = JSON.parse(sessionStorage.getItem("xiaoban-audio-report-assistant") || "{}");
      return report.phase === "recording" && report.samples > 16000;
    });
    await page.mouse.up();
    await expect(page.locator(".app")).toHaveAttribute("data-font-level", String(level));
    await page.waitForFunction(() => JSON.parse(sessionStorage.getItem("xiaoban-audio-report-assistant") || "{}").phase === "done");
    await expect(mic).toBeEnabled();
    expect(await page.evaluate(() => localStorage.getItem("xiaoban-font-level"))).toBe(String(level));
  }
});

test("今日推荐保留底部导航和麦克风，操作按钮不被遮挡", async ({ page }) => {
  await page.goto("/");
  await page.locator(".featured-skill").click();
  await expect(page.getByRole("navigation", { name: "主要导航" })).toBeVisible();
  await expect(page.getByRole("button", { name: "小伴语音助手" })).toBeVisible();
  await expect(page.getByRole("navigation").getByRole("link")).toHaveText(["首页", "技能广场", "陪练", "分享"]);
  const actions = await page.locator(".recommendation-actions").boundingBox();
  const nav = await page.locator(".bottom-nav").boundingBox();
  expect(actions!.y + actions!.height).toBeLessThanOrEqual(nav!.y + 1);
  await page.screenshot({ path: "../../artifacts/ui/recommendation-bottom-nav.png" });
});

test("分享收藏可在我的收藏查看，刷新保留，取消不删除作品", async ({ page, request }) => {
  const auth = await request.post("/api/v1/auth/register", { data: { username: "saved_" + Date.now(), password: "saved-browser-test-123" } });
  const { access_token } = await auth.json();
  await page.addInitScript(t => sessionStorage.setItem("xiaoban-token", t), access_token);
  await page.goto("/share");
  const work = page.locator('.feed-list [data-work-id="example-writing"]');
  await work.scrollIntoViewIfNeeded();
  await work.getByRole("button", { name: "收藏", exact: true }).click();
  await expect(work.getByRole("button", { name: "已收藏", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "我的", exact: true }).click();
  await page.getByRole("button", { name: "我的收藏", exact: true }).click();
  const cards = page.getByRole("region", { name: "我的收藏列表" }).locator(".my-work-card");
  await expect(cards).toHaveCount(1);
  await expect(page.getByRole("button", { name: "上传", exact: true })).toHaveCount(0);
  await page.screenshot({ path: "../../artifacts/ui/my-saved-mobile.png" });
  await page.reload();
  await page.getByRole("button", { name: "我的", exact: true }).click();
  await page.getByRole("button", { name: "我的收藏", exact: true }).click();
  await expect(cards).toHaveCount(1);
  await cards.first().click();
  await expect(page.getByRole("dialog", { name: "查看作品" })).toBeVisible();
  await page.getByRole("button", { name: "取消收藏", exact: true }).click();
  await expect(page.getByText("暂无收藏", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "社区", exact: true }).click();
  await expect(page.locator('.feed-list [data-work-id="example-writing"]')).toHaveCount(1);
});
