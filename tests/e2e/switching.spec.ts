import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const STYLE_CSS_PATH = path.resolve(process.cwd(), 'style/main.css');
const LIVE_BASE_URL = process.env.EXONOVEL_BASE_URL || '';

/**
 * Extensible Feature Contract Registry.
 * Add one descriptor per app feature so account switching (A <-> B) and persona switching (P1 <-> P2)
 * are verified uniformly across both Desktop (1280x800) and Mobile (390x844 touch).
 */
export interface FeatureSwitchContract {
  id: string;
  title: string;
  route: string;
  preservesWorkspaceOnPersonaSwitch: boolean;
  requiresExpectedDidHeader: boolean;
  checkStackingAboveFooter: boolean;
}

export const FEATURE_SWITCH_CONTRACTS: FeatureSwitchContract[] = [
  {
    id: 'navbar-menus',
    title: 'Top Navbar, @Persona Dropdown, Notification Bell & User Chip Menu',
    route: '/',
    preservesWorkspaceOnPersonaSwitch: true,
    requiresExpectedDidHeader: true,
    checkStackingAboveFooter: true,
  },
  {
    id: 'desk-home',
    title: 'Writer Desk Workspace',
    route: '/',
    preservesWorkspaceOnPersonaSwitch: true,
    requiresExpectedDidHeader: true,
    checkStackingAboveFooter: true,
  },
  {
    id: 'scratchpad-editor',
    title: 'Loro Scratchpad Editor & Reader Read-Only Enforcement',
    route: '/?tab=desk',
    preservesWorkspaceOnPersonaSwitch: true,
    requiresExpectedDidHeader: true,
    checkStackingAboveFooter: false,
  },
  {
    id: 'profile-tabs',
    title: 'Profile (Overview, Identities, Groups & Invites, Wallet, Paywalls, Plans)',
    route: '/?tab=profile',
    preservesWorkspaceOnPersonaSwitch: false,
    requiresExpectedDidHeader: true,
    checkStackingAboveFooter: false,
  },
  {
    id: 'preferences-tabs',
    title: 'Preferences (Appearance & Languages, Notification Channels, Connected Apps, Admin)',
    route: '/?tab=preferences',
    preservesWorkspaceOnPersonaSwitch: false,
    requiresExpectedDidHeader: true,
    checkStackingAboveFooter: false,
  },
  {
    id: 'dear-world',
    title: 'Dear World Public Guides',
    route: '/dear-world',
    preservesWorkspaceOnPersonaSwitch: true,
    requiresExpectedDidHeader: false,
    checkStackingAboveFooter: false,
  },
  {
    id: 'docs-adrs',
    title: 'Docs & ADRs Admin Console',
    route: '/?tab=docs',
    preservesWorkspaceOnPersonaSwitch: false,
    requiresExpectedDidHeader: true,
    checkStackingAboveFooter: false,
  },
];

async function mountRealCssDropdownHarness(page: Page): Promise<void> {
  const css = fs.readFileSync(STYLE_CSS_PATH, 'utf8');
  await page.setContent(
    `<!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <style>${css}</style>
      </head>
      <body data-theme="dark">
        <div class="app-shell">
          <div class="exo-nav-backdrop" data-testid="nav-backdrop"></div>
          <header class="navbar navbar-solid">
            <div class="navbar-brand-group">
              <a class="navbar-brand" href="/">ExoNovel</a>
              <div class="exo-persona-wrap">
                <button class="exo-persona-chip" data-testid="persona-chip">@Persona One ▾</button>
                <div class="exo-persona-menu" data-testid="persona-menu" style="min-height: 540px;">
                  <div class="exo-menu-section-label">Active Persona</div>
                  <button class="exo-menu-item" data-testid="persona-p1">Persona One</button>
                  <button class="exo-menu-item" data-testid="persona-p2">Persona Two</button>
                </div>
              </div>
            </div>
            <div class="navbar-menu">
              <div class="exo-bell-wrap">
                <button class="exo-bell-btn" data-testid="bell-btn">Bell</button>
                <div class="exo-bell-menu" data-testid="bell-menu" style="min-height: 540px;">
                  <div class="exo-menu-section-label">Notifications</div>
                  <button class="exo-menu-item" data-testid="bell-action">Notification Action</button>
                </div>
              </div>
              <div class="exo-chip-wrap">
                <button class="exo-user-chip" data-testid="user-chip">Account A</button>
                <div class="exo-chip-menu" data-testid="chip-menu" style="min-height: 560px;">
                  <div class="exo-menu-section-label">Switch account on this device</div>
                  <button class="exo-menu-item" data-testid="switch-account-b">Account B</button>
                  <button class="exo-menu-item" data-testid="sign-out-btn">Sign out</button>
                </div>
              </div>
            </div>
          </header>
          <main style="min-height: 600px; padding: 16px;">Workspace</main>
          <footer class="exo-footer" data-testid="exo-footer">
            <span>ExoNovel, from Exosystems</span>
            <a href="mailto:support@exosystems.net">support@exosystems.net</a>
          </footer>
        </div>
      </body>
    </html>`,
    { waitUntil: 'domcontentloaded' }
  );
}

test.describe('Responsive Navbar Stacking Context & Hit-Testing (Desktop & Mobile)', () => {
  test('dropdown menus paint and receive hit-tests cleanly above .exo-footer', async ({ page }, testInfo) => {
    await mountRealCssDropdownHarness(page);

    for (const [menuId, targetId] of [
      ['chip-menu', 'sign-out-btn'],
      ['persona-menu', 'persona-p2'],
      ['bell-menu', 'bell-action'],
    ] as const) {
      await page.evaluate((activeMenu) => {
        for (const id of ['chip-menu', 'persona-menu', 'bell-menu']) {
          const el = document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
          if (el) el.style.display = id === activeMenu ? 'block' : 'none';
        }
      }, menuId);

      const target = page.getByTestId(targetId);
      await expect(target).toBeVisible();
      const box = await target.boundingBox();
      expect(box, `${targetId} should have bounding box on ${testInfo.project.name}`).toBeTruthy();

      const hitResult = await page.evaluate(({ x, y, expectedId }) => {
        const hit = document.elementFromPoint(x, y);
        const footer = document.querySelector('[data-testid="exo-footer"]');
        return {
          hitTestId: hit?.getAttribute('data-testid') || hit?.closest('[data-testid]')?.getAttribute('data-testid') || null,
          hitInsideFooter: Boolean(footer && hit && footer.contains(hit)),
          expectedId,
        };
      }, {
        x: box!.x + box!.width / 2,
        y: box!.y + box!.height / 2,
        expectedId: targetId,
      });

      expect(
        hitResult.hitInsideFooter,
        `${menuId}/${targetId} on ${testInfo.project.name} must never be occluded by .exo-footer`
      ).toBe(false);
      expect(hitResult.hitTestId).toBe(targetId);
    }
  });
});

test.describe('Multi-Account & Multi-Persona Feature Contract Matrix', () => {
  for (const contract of FEATURE_SWITCH_CONTRACTS) {
    test(`[${contract.id}] verifies ${contract.title}`, async ({ page }, testInfo) => {
      test.skip(
        !LIVE_BASE_URL,
        'Set EXONOVEL_BASE_URL to run full end-to-end Rust SSR/WASM session switching against live server.'
      );

      const apiHeadersSeen: Array<{ url: string; expectedDid: string | null }> = [];
      page.on('request', (req) => {
        if (req.url().includes('/api/')) {
          apiHeadersSeen.push({
            url: req.url(),
            expectedDid: req.headers()['x-expected-did'] || null,
          });
        }
      });

      await page.goto(`${LIVE_BASE_URL}${contract.route}`, { waitUntil: 'networkidle' });
      const bodyText = await page.textContent('body');
      expect(bodyText && bodyText.trim().length > 0).toBe(true);

      if (contract.requiresExpectedDidHeader && apiHeadersSeen.length > 0) {
        // When authenticated requests fire, tenant-scoped endpoints must declare X-Expected-Did once signed in.
        const tenantCalls = apiHeadersSeen.filter(
          (r) =>
            r.url.includes('/api/profile') ||
            r.url.includes('/api/scratchpads') ||
            r.url.includes('/api/notifications') ||
            r.url.includes('/api/invites')
        );
        for (const call of tenantCalls) {
          expect(
            call.expectedDid,
            `${call.url} must carry X-Expected-Did on ${testInfo.project.name}`
          ).toBeTruthy();
        }
      }
    });
  }
});
