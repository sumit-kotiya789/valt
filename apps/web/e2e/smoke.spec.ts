import { expect, test, type Page } from '@playwright/test';

const PW = 'e2e master password 123';
const EXPORT_PW = 'e2e export password 456';

/** Network is never used: fail the test if the page requests anything off-origin. */
function guardNetwork(page: Page) {
  const off: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (
      !['localhost', '127.0.0.1'].includes(u.hostname) &&
      !u.protocol.startsWith('blob') &&
      !u.protocol.startsWith('data')
    )
      off.push(r.url());
  });
  return off;
}

// These tests drive the list UI: start every page in the simple (2D) view, not Jalraj's 3D house.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() =>
    // eslint-disable-next-line no-restricted-globals -- a non-secret view pref, set before the app loads
    localStorage.setItem('vault.prefs', JSON.stringify({ view: 'simple' })),
  );
});

/** Export, import, sync and verify live in the sidebar's folded Tools section. */
async function openTools(page: Page) {
  const tools = page.locator('details', { has: page.locator('summary', { hasText: 'Tools' }) });
  if (!(await tools.first().evaluate((d) => (d as HTMLDetailsElement).open)))
    await tools.first().locator('summary').click();
}

async function createVault(page: Page) {
  await page.goto('/?nofsa');
  await page.getByRole('button', { name: 'Create new vault' }).click();
  await page.getByLabel('Vault name').fill('E2E');
  await page.getByLabel('Master password', { exact: true }).fill(PW);
  await page.getByLabel('Confirm password').fill(PW);
  const vaultDl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Next' }).click();
  await vaultDl;
  const rk = (await page.getByTestId('recovery-key').textContent())!.trim();
  expect(rk).toMatch(/^[A-Z2-7]{4}(-[A-Z2-7]{3,4}){13}$/);
  await page.getByText('I have stored the recovery key').click();
  await page.getByRole('button', { name: 'Next' }).click();
  const backupDl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Create backup' }).click();
  expect((await backupDl).suggestedFilename()).toMatch(/^vault-\d{8}-\d{4}\.vault$/);
  await expect(
    page.getByTestId('item-list').or(page.getByText('Your vault is empty')),
  ).toBeVisible();
  return rk;
}

test('create, add file, env reveal/mask, lock/unlock, export/import, auto-lock', async ({
  page,
}) => {
  const off = guardNetwork(page);
  await page.clock.install();
  await createVault(page);
  await expect(page.getByTestId('backup-status')).toHaveText('Last backup: today');

  // add a file and preview it from memory
  await page.getByTestId('file-input').setInputFiles({
    name: 'hello.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('hello from e2e'),
  });
  await page.getByRole('option', { name: /hello\.txt/ }).click();
  await expect(page.getByText('hello from e2e')).toBeVisible();

  // env set: values masked, reveal, auto re-mask after 10 s
  await page.getByTestId('new').click();
  await page.getByRole('menuitem', { name: 'Env set' }).click();
  const envDialog = page.getByRole('dialog', { name: 'New env set' });
  await envDialog.getByLabel('Project').fill('api');
  await envDialog.getByLabel('Environment').fill('prod');
  await envDialog
    .getByLabel('Paste .env contents')
    .fill('API_KEY=supersecret-value\nDEBUG=false\n');
  await envDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('env-table')).toBeVisible();
  await expect(page.getByText('supersecret-value')).toHaveCount(0);
  await page.getByRole('button', { name: 'Reveal API_KEY' }).click();
  await expect(page.getByTestId('secret-API_KEY')).toHaveText('supersecret-value');
  await page.clock.runFor(11_000);
  await expect(page.getByTestId('secret-API_KEY')).not.toHaveText('supersecret-value');

  // lock: keys wiped, unsaved changes survive (encrypted snapshot)
  await page.getByTestId('lock').click();
  await expect(page.getByRole('button', { name: 'Unlock' })).toBeVisible();
  await expect(page.getByText('hello.txt')).toHaveCount(0);
  await page.getByLabel('Master password').fill('wrong password here');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByRole('alert')).toContainText('Wrong password');
  await page.getByLabel('Master password').fill(PW);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByRole('option', { name: /hello\.txt/ })).toBeVisible();

  // export whole vault with its own password
  await openTools(page);
  await page.getByRole('button', { name: 'Export', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByLabel('Master password', { exact: true }).fill(EXPORT_PW);
  await dialog.getByLabel('Confirm password').fill(EXPORT_PW);
  const exportDl = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export' }).click();
  const exp = await exportDl;
  expect(exp.suggestedFilename()).toMatch(/^export-\d{8}-\d{4}\.vault$/);
  const exportPath = await exp.path();

  // import it back (merge): identical items are recognised, nothing duplicated
  await openTools(page);
  await page.getByRole('button', { name: 'Import export file' }).first().click();
  const imp = page.getByRole('dialog', { name: 'Import export file' });
  const chooser = page.waitForEvent('filechooser');
  await imp.getByRole('button', { name: 'Choose export file' }).click();
  await (await chooser).setFiles(exportPath);
  await imp.getByLabel('Export password').fill(EXPORT_PW);
  await imp.getByRole('button', { name: 'Unlock' }).click();
  await expect(imp.getByTestId('import-summary')).toContainText('2 items');
  await expect(imp.getByText('Integrity verified.')).toBeVisible();
  await imp.getByRole('button', { name: 'Merge into the current vault' }).click();
  await expect(page.getByText(/Import done: 0 added.*2 identical/)).toBeVisible();

  // auto-lock after 5 minutes of inactivity
  await page.clock.runFor(5 * 60_000 + 10_000);
  await expect(page.getByRole('button', { name: 'Unlock' })).toBeVisible();

  expect(off).toEqual([]);
});

test('wallet: address in clear, recovery phrase masked, reveal shows numbered words', async ({
  page,
}) => {
  await page.clock.install();
  await createVault(page);
  await page.getByTestId('new').click();
  await page.getByRole('menuitem', { name: 'Wallet' }).click();
  const dlg = page.getByRole('dialog', { name: 'New wallet' });
  await dlg.getByLabel('Label').fill('Cold ETH');
  await dlg.getByLabel('Network').fill('Ethereum');
  await dlg.getByLabel('Public key / address').fill('0x52908400098527886E0F7030069857D2E4169EE7');
  const seed = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
  await dlg.getByLabel('Recovery phrase').fill(`  ${seed.replace(/ (wave|legal)/g, '\n$1')} `);
  await dlg.getByLabel('Private key').fill('4c0883a69102937d6231471b5dbb6204fe512961');
  await dlg.getByRole('button', { name: 'Save', exact: true }).click();

  await expect(page.getByTestId('wallet-address')).toHaveText(
    '0x52908400098527886E0F7030069857D2E4169EE7',
  );
  await expect(
    page.getByRole('option', { name: /Cold ETH.*Ethereum · 0x529084…169EE7/ }),
  ).toBeVisible();
  await expect(page.getByText('sausage')).toHaveCount(0);
  await page.getByRole('button', { name: 'Reveal Recovery phrase' }).click();
  const words = page.getByTestId('seed-words').getByRole('listitem');
  await expect(words).toHaveCount(12);
  await expect(words.nth(5)).toHaveText('6sausage');
  await page.clock.runFor(11_000);
  await expect(page.getByTestId('seed-words')).toHaveCount(0);
});

test('sync: copies edited apart; one-sided changes apply, the two-sided one asks', async ({
  page,
}) => {
  const note = async (p: Page, title: string, md: string) => {
    await p.getByTestId('new').click();
    await p.getByRole('menuitem', { name: 'Note' }).click();
    const d = p.getByRole('dialog', { name: 'New secure note' });
    await d.getByLabel('Title').fill(title);
    await d.getByLabel('Markdown').fill(md);
    await d.getByRole('button', { name: 'Save', exact: true }).click();
  };
  const edit = async (p: Page, title: string, md: string) => {
    await p.getByRole('option', { name: new RegExp(`^${title}`) }).click();
    await p.getByRole('button', { name: 'Edit', exact: true }).click();
    await p.getByLabel('Markdown').fill(md);
    await p.getByRole('button', { name: 'Save', exact: true }).click();
  };
  const download = async (p: Page) => {
    const dl = p.waitForEvent('download');
    await p.getByTestId('save').click();
    return (await dl).path();
  };

  // "PC": a vault with one note, its file goes to the "phone"
  await createVault(page);
  await note(page, 'Shared', 'base');
  await note(page, 'Mail', 'old');
  const first = await download(page);
  const phone = await page.context().newPage();
  await phone.goto('/?nofsa');
  const chooser = phone.waitForEvent('filechooser');
  await phone.getByRole('button', { name: 'Open vault' }).click();
  await (await chooser).setFiles(first);
  await phone.getByLabel('Master password').fill(PW);
  await phone.getByRole('button', { name: 'Unlock' }).click();

  // edited apart: both change Shared, the phone changes Mail, each adds a note
  await edit(page, 'Shared', 'pc edit');
  await note(page, 'PC only', 'x');
  await edit(phone, 'Shared', 'phone edit');
  await edit(phone, 'Mail', 'new');
  await note(phone, 'Phone only', 'y');
  const fromPhone = await download(phone);

  // the phone's file comes back to the PC: no password (same vault), one question
  await openTools(page);
  await page.getByRole('button', { name: 'Sync with another copy' }).click();
  const dlg = page.getByRole('dialog', { name: 'Sync with another copy' });
  const pick = page.waitForEvent('filechooser');
  await dlg.getByRole('button', { name: 'Choose the other copy' }).click();
  await (await pick).setFiles(fromPhone);
  await expect(dlg.getByTestId('sync-summary')).toHaveText('1 new · 1 updated · 1 changed on both');
  await expect(dlg.getByRole('button', { name: 'Sync now' })).toBeDisabled();
  await dlg.getByText("This device's").click();
  await dlg.getByRole('button', { name: 'Sync now' }).click();
  await expect(page.getByText('Synced: 1 new, 1 updated, 1 settled.')).toBeVisible();
  await dlg.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('option', { name: /^Phone only/ })).toBeVisible();
  await page.getByRole('option', { name: /^Mail/ }).click();
  await expect(page.getByRole('article', { name: 'Mail' }).getByText('new')).toBeVisible();
  await page.getByRole('option', { name: /^Shared/ }).click();
  await expect(page.getByRole('article', { name: 'Shared' }).getByText('pc edit')).toBeVisible();
});

test('verify backup reports pass, wrong password reports error @mobile', async ({ page }) => {
  await page.goto('/?nofsa');
  await page.getByRole('button', { name: 'Create new vault' }).click();
  await page.getByLabel('Master password', { exact: true }).fill(PW);
  await page.getByLabel('Confirm password').fill(PW);
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Next' }).click();
  const file = await (await dl).path();
  await page.goto('/?nofsa');
  await page.getByRole('button', { name: 'Verify a backup' }).click();
  const d = page.getByRole('dialog', { name: 'Verify backup' });
  const chooser = page.waitForEvent('filechooser');
  await d.getByRole('button', { name: 'Choose vault or backup file' }).click();
  await (await chooser).setFiles(file);
  await d.getByLabel('Password').fill(PW);
  await d.getByRole('button', { name: 'Verify backup' }).click();
  await expect(d.getByTestId('verify-report')).toContainText('PASS');
  await d.getByLabel('Password').fill('not the right password');
  await d.getByRole('button', { name: 'Verify backup' }).click();
  await expect(d.getByTestId('verify-report')).toContainText('FAIL');
});

test('strict CSP blocks network APIs at runtime', async ({ page }) => {
  await page.goto('/?nofsa');
  const r = await page.evaluate(async () => {
    const out: string[] = [];
    try {
      await fetch('https://example.com');
      out.push('fetch ok');
    } catch {
      out.push('fetch blocked');
    }
    try {
      new WebSocket('wss://example.com');
      out.push('ws ok');
    } catch {
      out.push('ws blocked');
    }
    return out;
  });
  expect(r).toEqual(['fetch blocked', 'ws blocked']);
});
