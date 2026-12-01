/**
 * Playwright screenshot script for CertMasterAI_UI_Walkthrough_v1.pptx
 * Targets: 05_exam_player, 06_explanation_panel, 07_result_screen,
 *          09_assistant (with query), 10_planner_config, 11_planner_plan
 */
import { chromium } from "playwright";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCREENSHOTS_DIR = path.join(__dirname, "..", "screenshots");
const BASE_URL = "http://localhost:3000";
const EMAIL = "admin@certmaster.dev";
const PASSWORD = "Admin@1234";
const VIEWPORT = { width: 1440, height: 900 };

async function login(page) {
  await page.goto(`${BASE_URL}/login`);
  await page.waitForSelector('input[type="email"]', { timeout: 10000 });
  await page.fill('input[type="email"]', EMAIL);
  await page.fill('input[type="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL(/dashboard/, { timeout: 15000 });
  console.log("✓ Logged in");
}

async function screenshotExam(page) {
  // Navigate to exam setup for AI-102
  await page.goto(`${BASE_URL}/exams/AI-102`);
  await page.waitForSelector("text=Session Configuration", { timeout: 20000 });

  // Ensure study mode is selected (click Study button)
  const studyBtn = page.locator('button:has-text("Study")').first();
  await studyBtn.click();
  await page.waitForTimeout(500);

  // Keep question count at 20 (default), click Start
  await page.click('button:has-text("Start")');

  // Wait for exam questions to load (generation can take time)
  console.log("  Waiting for exam questions to generate (up to 90s)...");
  await page.waitForSelector('[data-testid="question-renderer"], .question-text, h2, .prose', {
    timeout: 90000,
  });
  // Extra wait for full render
  await page.waitForTimeout(2000);

  // Screenshot: exam player
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "05_exam_player.png"), fullPage: false });
  console.log("✓ 05_exam_player.png");

  // Click the first answer option to trigger explanation in study mode
  const options = page.locator('button[role="radio"], input[type="radio"], label:has(input[type="radio"]), .answer-option, [data-choice]');
  const optionCount = await options.count();
  if (optionCount > 0) {
    await options.first().click();
    await page.waitForTimeout(1500);
  } else {
    // Try clicking any clickable option-like element
    const anyOption = page.locator('li button, .option-btn, [class*="option"]').first();
    if (await anyOption.count()) await anyOption.click();
    await page.waitForTimeout(1500);
  }

  // Screenshot: explanation panel (after answering in study mode)
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "06_explanation_panel.png"), fullPage: false });
  console.log("✓ 06_explanation_panel.png");

  // Navigate to last question and submit
  // Click Next until we reach the last question
  let attempts = 0;
  while (attempts < 25) {
    const nextBtn = page.locator('button:has-text("Next")').last();
    const isDisabled = await nextBtn.getAttribute("disabled");
    if (isDisabled !== null) break;
    await nextBtn.click();
    await page.waitForTimeout(400);
    attempts++;
  }

  // Click Submit button
  const submitBtn = page.locator('button:has-text("Submit")');
  if (await submitBtn.count()) {
    await submitBtn.click();
    await page.waitForTimeout(800);
    // Confirm submission if a dialog appears
    const confirmBtn = page.locator('button:has-text("Submit")').last();
    if (await confirmBtn.count()) {
      await confirmBtn.click();
    }
    await page.waitForTimeout(2000);
  }

  // Screenshot: result screen
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "07_result_screen.png"), fullPage: false });
  console.log("✓ 07_result_screen.png");
}

async function screenshotAssistant(page) {
  await page.goto(`${BASE_URL}/assistant`);
  await page.waitForSelector('textarea, input[type="text"], [placeholder*="question"], [placeholder*="ask"]', { timeout: 15000 });
  await page.waitForTimeout(1000);

  // Type a meaningful query
  const input = page.locator('textarea, input[type="text"]').first();
  await input.fill("What are the key Azure AI services and capabilities covered in the AI-102 exam?");
  await page.waitForTimeout(400);

  // Submit the query
  const sendBtn = page.locator('button[type="submit"], button:has-text("Send"), button:has([class*="send"]), button:has(svg)').last();
  await sendBtn.click();

  // Wait for the assistant response to appear
  console.log("  Waiting for assistant response (up to 60s)...");
  await page.waitForTimeout(3000);
  // Wait for response content — look for more text appearing
  try {
    await page.waitForFunction(
      () => document.querySelectorAll('[class*="message"], [class*="response"], [class*="chat"]').length > 1,
      { timeout: 60000 }
    );
  } catch {
    // If we can't detect response, just wait a bit more
    await page.waitForTimeout(10000);
  }
  await page.waitForTimeout(2000);

  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "09_assistant.png"), fullPage: false });
  console.log("✓ 09_assistant.png");
}

async function screenshotPlanner(page) {
  await page.goto(`${BASE_URL}/planner`);
  await page.waitForSelector('select, [role="combobox"], input, .planner', { timeout: 15000 });
  await page.waitForTimeout(1500);

  // Screenshot: planner config (before generating)
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "10_planner_config.png"), fullPage: false });
  console.log("✓ 10_planner_config.png");

  // Try to generate a plan: find the exam select and pick AI-102
  const examSelect = page.locator('select').first();
  if (await examSelect.count()) {
    await examSelect.selectOption({ label: /AI-102/ });
  }

  // Click generate / create plan button
  const generateBtn = page.locator(
    'button:has-text("Generate"), button:has-text("Create Plan"), button:has-text("Build Plan"), button:has-text("Start")'
  ).first();
  if (await generateBtn.count()) {
    await generateBtn.click();
    console.log("  Waiting for planner to generate plan (up to 60s)...");
    await page.waitForTimeout(3000);
    try {
      await page.waitForFunction(
        () => {
          const text = document.body.innerText.toLowerCase();
          return text.includes("week") || text.includes("day") || text.includes("study") || text.includes("plan");
        },
        { timeout: 60000 }
      );
    } catch {
      await page.waitForTimeout(10000);
    }
    await page.waitForTimeout(2000);
  }

  // Screenshot: planner with plan result
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "11_planner_plan.png"), fullPage: false });
  console.log("✓ 11_planner_plan.png");
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();

  try {
    await login(page);
    console.log("\n── Exam screenshots ──");
    await screenshotExam(page);
    console.log("\n── Assistant screenshot ──");
    await screenshotAssistant(page);
    console.log("\n── Planner screenshots ──");
    await screenshotPlanner(page);
    console.log("\n✅ All screenshots captured.");
  } catch (err) {
    console.error("ERROR:", err.message);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, "_debug_error.png") });
    process.exit(1);
  } finally {
    await browser.close();
  }
})();
