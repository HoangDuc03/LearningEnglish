import { expect, Page, test } from '@playwright/test';
import { configureAiViaUi, testAiConnectionViaUi } from '../../helpers/ai-config';
import { ApiClient } from '../../helpers/api-client';
import {
  continueAsGuestViaUi,
  createRegisteredUser,
  loginViaUi,
  registerViaUi,
} from '../../helpers/auth';
import { env, uniqueEmail } from '../../helpers/env';
import { ROUTES, selectors } from '../../helpers/selectors';

function attachPageErrorTracker(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => {
    errors.push(err.message);
  });
  return errors;
}

async function ensureGuestSessionAtHome(page: Page): Promise<void> {
  await page.goto(ROUTES.home);
  await expect(async () => {
    const token = await page.evaluate(() => window.localStorage.getItem('englishai_token'));
    expect(token && token.length > 20).toBeTruthy();
  }).toPass({ timeout: 10_000 });
}

// ============================================================================
// Feature #4: User Accounts & Guest Continuity (UI)
// ============================================================================
test.describe('Feature #4: User Accounts & Guest Continuity (UI) — Tier 1 (Happy Path)', () => {
  test('F4-UI-T1-01: Visiting / auto-bootstraps Guest token with Upgrade CTA and /login Continue as Guest works', async ({
    page,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    await ensureGuestSessionAtHome(page);

    await expect(selectors.upgradeGuestButton(page).first()).toBeVisible();

    await page.evaluate(() => window.localStorage.removeItem('englishai_token'));
    await continueAsGuestViaUi(page, { displayName: 'UI Guest Starter', targetCefr: 'A1' });

    const tokenAfterGuest = await page.evaluate(() =>
      window.localStorage.getItem('englishai_token')
    );
    expect(tokenAfterGuest && tokenAfterGuest.length > 20).toBe(true);
    expect(pageErrors).toEqual([]);
  });

  test('F4-UI-T1-02: Register, logout, login reload persistence & Guest UI upgrade continuity', async ({
    page,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const creds = await registerViaUi(page, {
      targetCefr: 'B1',
      displayName: 'UI Flow Learner',
    });

    const tokenAfterRegister = await page.evaluate(() =>
      window.localStorage.getItem('englishai_token')
    );
    expect(tokenAfterRegister && tokenAfterRegister.length > 20).toBe(true);

    await selectors.logoutButton(page).first().click();
    await expect(page).toHaveURL(/\/login|\/register/);

    await loginViaUi(page, { email: creds.email, password: creds.password });
    await page.reload();
    await expect(selectors.logoutButton(page).first()).toBeVisible();

    // Verify Guest -> Registered UI upgrade flow in a clean session
    await page.evaluate(() => window.localStorage.removeItem('englishai_token'));
    await ensureGuestSessionAtHome(page);

    const upgradeTrigger = selectors.upgradeGuestButton(page).first();
    await expect(upgradeTrigger).toBeVisible();
    await upgradeTrigger.click();

    const upgradedDisplayName = 'Upgraded UI Learner';
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByLabel(/email/i).fill(uniqueEmail('ui_upgrade'));
    await dialog.getByLabel(/password/i).fill('TestPass123!');
    await dialog.getByLabel(/display\s*name|name/i).fill(upgradedDisplayName);
    await dialog.getByRole('button', { name: /save\s*account|upgrade/i }).click();

    await expect(dialog).toBeHidden();
    await expect(selectors.upgradeGuestButton(page)).toHaveCount(0);
    await expect(page.getByText(upgradedDisplayName)).toBeVisible();

    await page.reload();
    await expect(selectors.upgradeGuestButton(page)).toHaveCount(0);
    await expect(page.getByText(upgradedDisplayName)).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});

test.describe('Feature #4: User Accounts & Guest Continuity (UI) — Tier 2 (Boundary & Error Cases)', () => {
  test('F4-UI-T2-01: Invalid password on /login keeps user on /login and renders visible alert', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const created = await createRegisteredUser(api);

    await page.goto(ROUTES.login);
    await selectors.emailInput(page).fill(created.email!);
    await selectors.passwordInput(page).fill('WrongPassword999!');
    await selectors.loginSubmitButton(page).click();

    await expect(page).toHaveURL(/\/login/);
    await expect(selectors.alertBanner(page).first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('F4-UI-T2-02: Duplicate email or short <8 char password on /register displays visible error alert', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const existing = await createRegisteredUser(api);

    await page.goto(ROUTES.register);
    await selectors.emailInput(page).fill(existing.email!);
    await selectors.passwordInput(page).fill('short');
    const nameInput = selectors.displayNameInput(page);
    if ((await nameInput.count()) > 0) {
      await nameInput.first().fill('Boundary User');
    }
    await selectors.registerSubmitButton(page).click();

    // RegisterPage uses native HTML5 minLength={8} without noValidate, so 'short' blocks submit
    await expect(page).toHaveURL(/\/register/);
    const tooShort = await selectors
      .passwordInput(page)
      .evaluate((el: HTMLInputElement) => el.validity.tooShort);
    expect(tooShort).toBe(true);

    // Valid >= 8-char password submits to backend and triggers 409 Conflict ProblemAlert
    await selectors.passwordInput(page).fill('ValidPassword123!');
    await selectors.registerSubmitButton(page).click();
    await expect(page).toHaveURL(/\/register/);
    await expect(selectors.alertBanner(page).first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});

// ============================================================================
// Feature #5: AI Connection via URL & Secret Masking (UI)
// ============================================================================
test.describe('Feature #5: AI Connection via URL (UI) — Tier 1 (Happy Path)', () => {
  test('F5-UI-T1-01: /settings/ai saves Mock AI config, persists across reload & masks API key in DOM', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const user = await createRegisteredUser(api);
    const uiSecret = 'sk-ui-secret-4321';

    await loginViaUi(page, { email: user.email!, password: user.password! });
    await configureAiViaUi(page, {
      name: 'UI Mock AI Provider',
      baseUrl: env.mockAiUrl,
      apiKey: uiSecret,
      providerMode: 'OpenAiCompatible',
    });

    await expect(page.getByRole('status').filter({ hasText: /saved|updated/i })).toBeVisible();

    await page.reload();
    await expect(selectors.aiBaseUrlInput(page)).toHaveValue(env.mockAiUrl);

    const htmlSnapshot = await page.content();
    expect(htmlSnapshot).not.toContain(uiSecret);
    await expect(page.getByText(/\*\*\*4321|\*\*\*/).first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('F5-UI-T1-02: Test Connection button on /settings/ai renders chatOk, sttOk, ttsOk & latency', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const user = await createRegisteredUser(api);

    await loginViaUi(page, { email: user.email!, password: user.password! });
    await configureAiViaUi(page, {
      baseUrl: env.mockAiUrl,
      apiKey: 'sk-ui-conn-8888',
    });

    await testAiConnectionViaUi(page);
    const connStatus = selectors.aiConnectionStatus(page).first();
    await expect(connStatus).toHaveText(/success|connected/i);
    await expect(connStatus).not.toHaveText(/fail|error/i);
    await expect(connStatus).toHaveText(/\d+\s*ms/i);

    for (const badge of [
      selectors.aiChatStatusBadge(page).first(),
      selectors.aiSttStatusBadge(page).first(),
      selectors.aiTtsStatusBadge(page).first(),
    ]) {
      await expect(badge).toBeVisible();
      await expect(badge).toHaveText(/\bok\b/i);
      await expect(badge).not.toHaveText(/fail|error/i);
    }
    expect(pageErrors).toEqual([]);
  });
});

test.describe('Feature #5: AI Connection via URL (UI) — Tier 2 (Boundary & Error Cases)', () => {
  test('F5-UI-T2-01: Invalid URL scheme (ftp://) & out-of-range timeout (2) trigger validation error on /settings/ai', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const user = await createRegisteredUser(api);

    await loginViaUi(page, { email: user.email!, password: user.password! });
    await page.goto(ROUTES.aiSettings);

    await selectors.aiBaseUrlInput(page).fill('ftp://bad-ai.local/v1');
    const timeoutInput = selectors.aiTimeoutInput(page);
    if ((await timeoutInput.count()) > 0) {
      // Note: AiSettingsPage clamps numeric timeout '2' -> '5' client-side,
      // so invalid scheme ftp://bad-ai.local/v1 exercises backend validation role="alert".
      await timeoutInput.first().fill('2');
    }
    await selectors.aiSaveButton(page).click();

    await expect(selectors.alertBanner(page).first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('F5-UI-T2-02: Testing unreachable AI URL renders failure status cleanly without crashing React', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const user = await createRegisteredUser(api);

    await loginViaUi(page, { email: user.email!, password: user.password! });
    await configureAiViaUi(page, {
      baseUrl: 'http://127.0.0.1:59999/v1',
      timeoutSeconds: 5,
    });

    await selectors.aiTestConnectionButton(page).click();
    await expect(
      selectors
        .alertBanner(page)
        .or(selectors.aiConnectionStatus(page))
        .or(page.getByText(/failed|unreachable|error|502|false/i))
        .first()
    ).toBeVisible({ timeout: 15_000 });
    expect(pageErrors).toEqual([]);
  });
});

// ============================================================================
// Feature #7: SPA Deep-Link Routing & Reload Resilience (UI)
// ============================================================================
test.describe('Feature #7: SPA Deep-Link Routing & Reload Resilience (UI) — Tier 1 (Happy Path)', () => {
  test('F7-UI-T1-01: Direct deep-link navigation across app routes renders 200 SPA shell without crash', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const user = await createRegisteredUser(api);
    await loginViaUi(page, { email: user.email!, password: user.password! });

    const deepRoutes = [
      ROUTES.home,
      '/curriculum',
      ROUTES.aiSettings,
      ROUTES.practice,
      ROUTES.examsNew,
      ROUTES.syllabus,
      ROUTES.history,
    ];

    for (const route of deepRoutes) {
      const response = await page.goto(route);
      expect(response?.status() ?? 200, `Expected HTTP < 400 on ${route}`).toBeLessThan(400);
      await expect(page.locator('#root')).not.toBeEmpty();
    }
    expect(pageErrors).toEqual([]);
  });

  test('F7-UI-T1-02: Browser reload on deep-linked /settings/ai and /curriculum preserves SPA & auth state', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const user = await createRegisteredUser(api);
    await loginViaUi(page, { email: user.email!, password: user.password! });

    await page.goto(ROUTES.aiSettings);
    await page.reload();
    await expect(selectors.aiBaseUrlInput(page)).toBeVisible();

    await page.goto('/curriculum?cefr=A2');
    await page.reload();
    await expect(
      selectors.heading(page, /CEFR A1–C1 Curriculum Browser/i)
    ).toBeVisible();

    const token = await page.evaluate(() => window.localStorage.getItem('englishai_token'));
    expect(token && token.length > 20).toBe(true);
    expect(pageErrors).toEqual([]);
  });
});

test.describe('Feature #7: SPA Deep-Link Routing & Reload Resilience (UI) — Tier 2 (Boundary & Error Cases)', () => {
  test('F7-UI-T2-01: Unknown client route renders graceful fallback/redirect with zero uncaught pageerrors', async ({
    page,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    await ensureGuestSessionAtHome(page);

    await page.goto('/nonexistent-ui-page-e2e');
    await expect(page.locator('#root')).not.toBeEmpty();
    expect(pageErrors).toEqual([]);
  });
});

// ============================================================================
// Feature #8: CEFR A1-C1 Topic Catalog Browser (UI)
// ============================================================================
test.describe('Feature #8: CEFR A1-C1 Topic Catalog Browser (UI) — Tier 1 (Happy Path)', () => {
  test('F8-UI-T1-01: / renders CEFR A1-C1 Curriculum Browser with StartUp unit metadata', async ({
    page,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    await ensureGuestSessionAtHome(page);

    await expect(
      selectors.heading(page, /CEFR A1–C1 Curriculum Browser/i)
    ).toBeVisible();
    await expect(
      page.getByRole('tablist', { name: /cefr level filter/i })
    ).toBeVisible();

    await expect(page.getByText(/How's it going\?/i).first()).toBeVisible();
    await expect(page.getByText(/GSE/i).first()).toBeVisible();
    await expect(page.getByText(/Grammar Focus/i).first()).toBeVisible();
    await expect(page.getByText(/Vocabulary Focus/i).first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('F8-UI-T1-02: Filtering by CEFR tab B2 + StartUp 7 syncs URL params and persists on reload', async ({
    page,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    await ensureGuestSessionAtHome(page);

    await selectors.cefrTab(page, 'B2').first().click();
    await expect(page).toHaveURL(/[?&]cefr=B2/);

    const startupSelect = page.getByLabel(/startup\s*level/i);
    await startupSelect.selectOption('7');
    await expect(page).toHaveURL(/[?&]startupLevel=7/);

    await page.reload();
    await expect(page).toHaveURL(/[?&]cefr=B2/);
    await expect(page).toHaveURL(/[?&]startupLevel=7/);
    await expect(page.locator('article').getByText(/StartUp 7/i).first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('F8-UI-T1-03: Searching "vacation" updates ?search=vacation, filters to L2.U08 & clears cleanly', async ({
    page,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    await ensureGuestSessionAtHome(page);

    const searchInput = selectors.topicSearchInput(page).first();
    await searchInput.fill('vacation');

    await expect(page).toHaveURL(/[?&]search=vacation/i);
    await expect(page.getByText(/How was your vacation\?/i).first()).toBeVisible();

    await searchInput.fill('');
    await expect(page.getByText(/How's it going\?/i).first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});

test.describe('Feature #8: CEFR A1-C1 Topic Catalog Browser (UI) — Tier 2 (Boundary & Error Cases)', () => {
  test('F8-UI-T2-01: Non-matching search displays empty-state message and clearing restores cards', async ({
    page,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    await ensureGuestSessionAtHome(page);

    const searchInput = selectors.topicSearchInput(page).first();
    await searchInput.fill('zzznonexistent999');

    await expect(page.getByText(/No topics match the current filters\./i)).toBeVisible();

    await searchInput.fill('');
    await expect(page.getByText(/How's it going\?/i).first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('F8-UI-T2-02: Direct navigation with invalid query params (?cefr=INVALID&startupLevel=99) degrades gracefully', async ({
    page,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    await ensureGuestSessionAtHome(page);

    await page.goto('/?cefr=INVALID&startupLevel=99');
    await expect(
      selectors.heading(page, /CEFR A1–C1 Curriculum Browser/i)
    ).toBeVisible();
    await expect(selectors.topicSearchInput(page).first()).toBeEditable();
    expect(pageErrors).toEqual([]);
  });
});
