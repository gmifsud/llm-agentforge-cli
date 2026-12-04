import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Store, type Catalog, type Explanation } from './store';
import { Library } from './library';

const library = { path: 'lib', built: true, builtAt: '', invalid: false, size: 1, add: [], remove: [], change: [], inSync: true };
const one = { id: 'p1', name: 'alpha', path: 'D:\\alpha', origin: 'session', local: true };
const two = { id: 'p2', name: 'beta', path: 'D:\\beta', origin: 'session', local: true };
const catalog = {
  generation: 'g1', startedAt: '', completedAt: '', status: 'complete', mergeAvailable: true, library,
  projects: [{ project: one, readAt: '', targets: [{ id: 'claude' }] }, { project: two, readAt: '', targets: [{ id: 'claude' }] }],
  health: null, sourceOrder: ['source'], sourceOrderExplicit: false, sinceLastBuild: null, sets: [], setAside: [], vaultGap: null, notAdapted: [],
  sources: [{ id: 'source', key: 'vault', kind: 'primary', name: 'Primary vault', location: 'fixture', root: 'fixture', state: 'available', revision: null, count: 1, rejectionCount: 0, error: null }],
  skills: [{ id: 'skill', sourceId: 'source', name: 'test-skill', relativePath: 'test-skill' }],
  winnerIds: ['skill'], collisions: [], keptIssues: [], rejected: [], warnings: [],
} as unknown as Catalog;
const URL = (id: string) => `/api/v1/projects/${id}/explain?target=claude&skill=test-skill`;
const explanation = (verdict: string) => ({
  skill: 'test-skill', target: 'claude', projectRoot: '', folder: '', wiring: { kind: 'vault-link', mark: '✓' }, reaches: true, lostAt: null, degraded: false, verdict,
  steps: [{ id: 'source', status: 'ok', summary: `Step for ${verdict}`, fix: null }],
}) as unknown as Explanation;

describe('Why this skill uses the project that is open', () => {
  let http: HttpTestingController, harness: RouterTestingHarness, host: HTMLElement;
  const settle = async () => { await harness.fixture.whenStable(); await Promise.resolve(); await harness.fixture.whenStable(); harness.detectChanges(); };
  const button = () => host.querySelector<HTMLButtonElement>('.explain button')!;
  const ask = async () => { button().click(); await settle(); };
  const verdicts = () => [...host.querySelectorAll('.explain h3')].map(h => h.textContent);
  const alerts = () => [...host.querySelectorAll('.explain [role="alert"]')].map(a => a.textContent);
  const open = async (url: string, projects = [one, two]) => {
    TestBed.inject(Store).context.set({ readOnly: false, platform: 'win32', projects } as never);
    harness = await RouterTestingHarness.create(); host = harness.fixture.nativeElement as HTMLElement;
    await harness.navigateByUrl(url, Library); await settle();
  };
  const go = async (url: string) => { await harness.navigateByUrl(url); await settle(); };

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([{ path: 'library', component: Library }])] });
    http = TestBed.inject(HttpTestingController);
    const store = TestBed.inject(Store);
    store.catalog.set(catalog); store.selectSkill('skill');
  });
  afterEach(() => http.verify());

  it('uses the project id from the library URL when there are two projects', async () => {
    await open('/library?project=p2');
    expect(button().disabled).toBe(false);
    expect(host.querySelector('.explain')!.textContent).toContain('Checks beta.');
    await ask();
    http.expectOne(URL('p2')).flush(explanation('Beta verdict'));
    await settle();
    expect(verdicts()).toEqual(['Beta verdict']);
  });

  it('stays disabled with the Fleet sentence when none is open and there is more than one project', async () => {
    await open('/library');
    expect(button().disabled).toBe(true);
    expect(host.querySelector('.explain')!.textContent).toContain('Open a project in Fleet first.');
    expect(host.querySelector<HTMLSelectElement>('#explain-agent')!.disabled).toBe(true);
  });

  it('uses the only project in the session when none is named', async () => {
    await open('/library', [one]);
    expect(button().disabled).toBe(false);
    expect(host.querySelector('.explain')!.textContent).toContain('Checks alpha.');
  });

  it('drops a finished verdict when the project changes', async () => {
    await open('/library?project=p1');
    await ask();
    http.expectOne(URL('p1')).flush(explanation('Alpha verdict'));
    await settle();
    expect(verdicts()).toEqual(['Alpha verdict']);
    await go('/library?project=p2');
    expect(verdicts()).toEqual([]);
    await go('/library?project=p1');
    expect(verdicts()).toEqual([]);
  });

  it('drops an error when the project changes', async () => {
    await open('/library?project=p1');
    await ask();
    http.expectOne(URL('p1')).flush({ error: { message: 'Alpha failed' } }, { status: 500, statusText: 'Server Error' });
    await settle();
    expect(alerts()).toEqual(['Alpha failed']);
    await go('/library?project=p2');
    expect(alerts()).toEqual([]);
    expect(button().disabled).toBe(false);
  });

  it('keeps a verdict that arrives after the project changed off the new project', async () => {
    await open('/library?project=p1');
    await ask();
    const first = http.expectOne(URL('p1'));
    await go('/library?project=p2');
    expect(button().textContent).toContain('Why this skill');
    first.flush(explanation('Alpha verdict'));
    await settle();
    expect(verdicts()).toEqual([]);
    expect(host.textContent).not.toContain('Step for Alpha verdict');
    await go('/library?project=p1');
    expect(verdicts()).toEqual([]);
  });

  it('keeps an error that arrives after the project changed off the new project', async () => {
    await open('/library?project=p1');
    await ask();
    const first = http.expectOne(URL('p1'));
    await go('/library?project=p2');
    first.flush({ error: { message: 'Alpha failed' } }, { status: 500, statusText: 'Server Error' });
    await settle();
    expect(alerts()).toEqual([]);
    await ask();
    http.expectOne(URL('p2')).flush(explanation('Beta verdict'));
    await settle();
    expect(verdicts()).toEqual(['Beta verdict']);
    expect(alerts()).toEqual([]);
  });
});
