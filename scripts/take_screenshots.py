"""
Playwright screenshot script for CertMasterAI UI Walkthrough PPT.
Retakes: 05_exam_player, 06_explanation_panel, 07_result_screen,
         09_assistant (with query result), 10_planner_config, 11_planner_plan
"""
import os
import sys
import time
from pathlib import Path
from playwright.sync_api import sync_playwright, TimeoutError as PwTimeout

SCREENSHOTS_DIR = Path(__file__).parent.parent / "screenshots"
BASE_URL = "http://localhost:3000"
EMAIL = "admin@certmaster.dev"
PASSWORD = "Admin@1234"
VIEWPORT = {"width": 1440, "height": 900}


def login(page):
    page.goto(f"{BASE_URL}/login")
    page.wait_for_selector('input[type="email"]', timeout=10000)
    page.fill('input[type="email"]', EMAIL)
    page.fill('input[type="password"]', PASSWORD)
    page.click('button[type="submit"]')
    # Admin users land on /admin, regular users on /dashboard
    import re
    page.wait_for_url(re.compile(r"/(dashboard|admin)"), timeout=20000)
    print("[OK] Logged in")


def screenshot_exam(page):
    # Navigate to AI-102 exam setup
    page.goto(f"{BASE_URL}/exams/AI-102")
    page.wait_for_selector("text=Session Configuration", timeout=20000)
    time.sleep(0.5)

    # Select Study mode
    study_buttons = page.locator("button").filter(has_text="Study")
    if study_buttons.count():
        study_buttons.first.click()
        time.sleep(0.4)

    # Click Start (study mode)
    start_btn = page.locator("button").filter(has_text="Start")
    if start_btn.count():
        start_btn.last.click()

    # Wait for exam questions to load (generation may take up to 90s)
    print("  Generating 20 questions for AI-102 (up to 90s)...")
    page.wait_for_url("**/exam/**", timeout=10000)
    # Wait until the loading spinner is gone and a question appears
    try:
        page.wait_for_selector("text=Generating Questions", timeout=5000)
    except PwTimeout:
        pass
    # Wait for loading to finish
    try:
        page.wait_for_selector("text=Generating Questions", state="detached", timeout=90000)
    except PwTimeout:
        pass
    time.sleep(2)

    # Screenshot: exam player with a question
    page.screenshot(path=str(SCREENSHOTS_DIR / "05_exam_player.png"))
    print("[OK] 05_exam_player.png")

    # Click the first answer option to get explanation in study mode
    clicked = False
    for selector in [
        "[role='radio']",
        "input[type='radio']",
        "button[class*='option']",
        "label:has(input)",
        ".option",
        "li button",
    ]:
        opts = page.locator(selector)
        if opts.count() > 0:
            opts.first.click()
            time.sleep(1.5)
            clicked = True
            break
    if not clicked:
        # Fallback: click anything that looks like a choice
        all_btns = page.locator("button")
        for i in range(min(all_btns.count(), 10)):
            btn = all_btns.nth(i)
            text = btn.text_content() or ""
            if text.strip() and len(text.strip()) < 200 and text.strip() not in ("Previous", "Next", "Submit", "Mark", "Hint", "Explain", "Feedback"):
                btn.click()
                time.sleep(1.5)
                break

    # Screenshot: explanation panel after answering
    page.screenshot(path=str(SCREENSHOTS_DIR / "06_explanation_panel.png"))
    print("[OK] 06_explanation_panel.png")

    # Navigate to last question
    for _ in range(25):
        next_btn = page.locator("button").filter(has_text="Next")
        if not next_btn.count() or next_btn.last.is_disabled():
            break
        next_btn.last.click()
        time.sleep(0.4)
        # Answer current question to enable submit
        for selector in ["[role='radio']", "input[type='radio']"]:
            opts = page.locator(selector)
            if opts.count() > 0:
                opts.first.click()
                time.sleep(0.3)
                break

    # Submit
    submit_btns = page.locator("button").filter(has_text="Submit")
    if submit_btns.count():
        submit_btns.last.click()
        time.sleep(0.8)
        # Confirm dialog
        confirm_btns = page.locator("button").filter(has_text="Submit")
        if confirm_btns.count():
            confirm_btns.last.click()
        time.sleep(3)

    # Screenshot: result screen
    page.screenshot(path=str(SCREENSHOTS_DIR / "07_result_screen.png"))
    print("[OK] 07_result_screen.png")


def screenshot_assistant(page):
    page.goto(f"{BASE_URL}/assistant")
    page.wait_for_load_state("networkidle", timeout=15000)
    time.sleep(1)

    # Find the chat input
    input_el = None
    for selector in ["textarea", "input[type='text']", "[contenteditable='true']"]:
        els = page.locator(selector)
        if els.count():
            input_el = els.first
            break

    if input_el is None:
        print("[WARN] Could not find assistant input, taking raw screenshot")
        page.screenshot(path=str(SCREENSHOTS_DIR / "09_assistant.png"))
        return

    query = "What are the key Azure AI services and capabilities I need to master for the AI-102 exam?"
    input_el.fill(query)
    time.sleep(0.4)

    # Submit the query
    for selector in [
        "button[type='submit']",
        "button:has(svg[class*='send'])",
        "form button",
        "button[aria-label*='send' i]",
        "button[aria-label*='submit' i]",
    ]:
        btns = page.locator(selector)
        if btns.count():
            btns.last.click()
            break
    else:
        input_el.press("Enter")

    print("  Waiting for assistant response (up to 90s)...")
    time.sleep(3)
    # Wait for a response to appear — detect new message blocks
    try:
        page.wait_for_function(
            "() => document.querySelectorAll('[class*=\"message\"], [class*=\"response\"], [class*=\"chat\"], [class*=\"bubble\"]').length > 1",
            timeout=90000,
        )
    except PwTimeout:
        # If detection fails, wait 15 more seconds
        time.sleep(15)
    time.sleep(2)

    page.screenshot(path=str(SCREENSHOTS_DIR / "09_assistant.png"))
    print("[OK] 09_assistant.png")


def screenshot_planner(page):
    page.goto(f"{BASE_URL}/planner")
    page.wait_for_load_state("networkidle", timeout=15000)
    time.sleep(1.5)

    # Screenshot: planner config view
    page.screenshot(path=str(SCREENSHOTS_DIR / "10_planner_config.png"))
    print("[OK] 10_planner_config.png")

    # Try to select AI-102 and generate a plan
    selects = page.locator("select")
    if selects.count():
        try:
            selects.first.select_option(label="AI-102")
        except Exception:
            try:
                selects.first.select_option(value="AI-102")
            except Exception:
                pass
        time.sleep(0.4)

    # Click generate/build/create plan button
    for text in ["Generate", "Create Plan", "Build Plan", "Generate Plan", "Start"]:
        btn = page.locator("button").filter(has_text=text)
        if btn.count():
            btn.first.click()
            break

    print("  Waiting for planner to generate study plan (up to 90s)...")
    time.sleep(3)
    try:
        page.wait_for_function(
            """() => {
                const text = document.body.innerText.toLowerCase();
                return text.includes('week') || text.includes('module') || text.includes('study plan') || text.includes('domain');
            }""",
            timeout=90000,
        )
    except PwTimeout:
        time.sleep(15)
    time.sleep(2)

    page.screenshot(path=str(SCREENSHOTS_DIR / "11_planner_plan.png"))
    print("[OK] 11_planner_plan.png")


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        context = browser.new_context(viewport=VIEWPORT)
        page = context.new_page()
        try:
            login(page)
            print("\n-- Exam screenshots --")
            screenshot_exam(page)
            print("\n-- Assistant screenshot --")
            screenshot_assistant(page)
            print("\n-- Planner screenshots --")
            screenshot_planner(page)
            print("\n[DONE] All screenshots captured successfully.")
        except Exception as exc:
            print(f"\nERROR: {exc}", file=sys.stderr)
            page.screenshot(path=str(SCREENSHOTS_DIR / "_debug_error.png"))
            raise
        finally:
            browser.close()


if __name__ == "__main__":
    main()
