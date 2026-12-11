import { expect, Page } from '@playwright/test';
import {
  ApiClient,
  CefrLevel,
  GuestRequest,
  RegisterRequest,
  UserDto,
} from './api-client';
import { uniqueEmail, uniqueId } from './env';
import { ROUTES, selectors } from './selectors';

export interface CreatedAuthSession {
  token: string;
  user: UserDto;
  email: string | null;
  password?: string;
  client: ApiClient;
}

export async function createRegisteredUser(
  api: ApiClient,
  overrides: Partial<RegisterRequest> & { setClientToken?: boolean } = {}
): Promise<CreatedAuthSession> {
  const email = overrides.email ?? uniqueEmail('learner');
  const password = overrides.password ?? 'TestPass123!';
  const displayName = overrides.displayName ?? `E2E Learner ${uniqueId('u')}`;
  const targetCefr: CefrLevel = overrides.targetCefr ?? 'A2';

  const res = await api.register({
    email,
    password,
    displayName,
    targetCefr,
  });

  if (!res.ok || !res.data?.token) {
    throw new Error(
      `Failed to register E2E user (${res.status}): ${res.rawText || 'empty body'}`
    );
  }

  if (overrides.setClientToken !== false) {
    api.setToken(res.data.token);
  }

  return {
    token: res.data.token,
    user: res.data.user,
    email,
    password,
    client: api.withToken(res.data.token),
  };
}

export async function createGuestUser(
  api: ApiClient,
  overrides: GuestRequest & { setClientToken?: boolean } = {}
): Promise<CreatedAuthSession> {
  const res = await api.createGuest({
    displayName: overrides.displayName ?? `Guest ${uniqueId('g')}`,
    targetCefr: overrides.targetCefr ?? 'A1',
  });

  if (!res.ok || !res.data?.token) {
    throw new Error(
      `Failed to create guest E2E user (${res.status}): ${res.rawText || 'empty body'}`
    );
  }

  if (overrides.setClientToken !== false) {
    api.setToken(res.data.token);
  }

  return {
    token: res.data.token,
    user: res.data.user,
    email: res.data.user.email ?? null,
    client: api.withToken(res.data.token),
  };
}

export async function loginUser(
  api: ApiClient,
  email: string,
  password: string,
  setClientToken = true
): Promise<CreatedAuthSession> {
  const res = await api.login({ email, password });

  if (!res.ok || !res.data?.token) {
    throw new Error(`Failed to login E2E user (${res.status}): ${res.rawText || 'empty body'}`);
  }

  if (setClientToken) {
    api.setToken(res.data.token);
  }

  return {
    token: res.data.token,
    user: res.data.user,
    email,
    password,
    client: api.withToken(res.data.token),
  };
}

export async function registerViaUi(
  page: Page,
  data: {
    email?: string;
    password?: string;
    displayName?: string;
    targetCefr?: CefrLevel;
  } = {}
): Promise<{ email: string; password: string; displayName: string; targetCefr: CefrLevel }> {
  const email = data.email ?? uniqueEmail('ui');
  const password = data.password ?? 'TestPass123!';
  const displayName = data.displayName ?? `UI Learner ${uniqueId('ui')}`;
  const targetCefr: CefrLevel = data.targetCefr ?? 'A2';

  await page.goto(ROUTES.register);
  await selectors.emailInput(page).fill(email);
  await selectors.passwordInput(page).fill(password);

  const nameInput = selectors.displayNameInput(page);
  if ((await nameInput.count()) > 0) {
    await nameInput.first().fill(displayName);
  }

  const cefrSelect = selectors.targetCefrSelect(page);
  if ((await cefrSelect.count()) > 0) {
    await cefrSelect.first().selectOption(targetCefr);
  }

  await selectors.registerSubmitButton(page).click();
  await expect(page).not.toHaveURL(new RegExp(`${ROUTES.register}$`));

  return { email, password, displayName, targetCefr };
}

export async function loginViaUi(
  page: Page,
  creds: { email: string; password: string }
): Promise<void> {
  await page.goto(ROUTES.login);
  await selectors.emailInput(page).fill(creds.email);
  await selectors.passwordInput(page).fill(creds.password);
  await selectors.loginSubmitButton(page).click();
  await expect(page).not.toHaveURL(new RegExp(`${ROUTES.login}$`));
}

export async function continueAsGuestViaUi(
  page: Page,
  opts: { displayName?: string; targetCefr?: CefrLevel } = {}
): Promise<void> {
  await page.goto(ROUTES.login);
  const nameInput = selectors.displayNameInput(page);
  if (opts.displayName && (await nameInput.count()) > 0) {
    await nameInput.first().fill(opts.displayName);
  }
  const cefrSelect = selectors.targetCefrSelect(page);
  if (opts.targetCefr && (await cefrSelect.count()) > 0) {
    await cefrSelect.first().selectOption(opts.targetCefr);
  }
  const guestButton = selectors.guestContinueButton(page);
  await guestButton.click();
  await expect(page).not.toHaveURL(
    new RegExp(`(?:${ROUTES.login}|${ROUTES.register})(?:[?#]|$)`)
  );
  await expect(guestButton).toBeHidden();
}

export async function upgradeGuestViaUi(
  page: Page,
  data: { email?: string; password?: string; displayName?: string } = {}
): Promise<{ email: string; password: string; displayName: string }> {
  const email = data.email ?? uniqueEmail('upgraded');
  const password = data.password ?? 'TestPass123!';
  const displayName = data.displayName ?? `Upgraded Learner ${uniqueId('up')}`;

  await selectors.emailInput(page).fill(email);
  await selectors.passwordInput(page).fill(password);
  const nameInput = selectors.displayNameInput(page);
  if ((await nameInput.count()) > 0) {
    await nameInput.first().fill(displayName);
  }
  await selectors.upgradeGuestButton(page).click();

  return { email, password, displayName };
}
