import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { Store, type Catalog, type Explanation } from './store';
import { Library } from './library';

const library = { path: 'lib', built: true, builtAt: '', invalid: false, size: 1, add: [], remove: [], change: [], inSync: true };
const project = { id: 'p1', name: 'demo', path: 'D:\\demo', origin: 'session', local: true };
const catalog = {
  generation: 'g1', startedAt: '', completedAt: '', status: 'complete', mergeAvailable: true, library,
  projects: [{ project, readAt: '', targets: [{ id: 'claude' }, { id: 'codex' }] }],
  health: null, sourceOrder: ['source'], sourceOrderExplicit: false, sinceLastBuild: null, sets: [], setAside: [], vaultGap: null, notAdapted: [],
  sources: [{ id: 'source', key: 'vault', kind: 'primary', name: 'Primary vault', location: 'fixture', root: 'fixture', state: 'available', revision: null, count: 1, rejectionCount: 0, error: null }],
  skills: [{ id: 'skill', sourceId: 'source', name: 'test-skill', relativePath: 'test-skill' }],
  winnerIds: ['skill'], collisions: [], keptIssues: [], rejected: [], warnings: [],
} as unknown as Catalog;
const URL = (target: string) => `/api/v1/projects/p1/explain?target=${target}&skill=test-skill`;
const explanation = (target: string, verdict: string) => ({
  skill: 'test-skill', target, projectRoot: 'D:\\demo', folder: '', wiring: { kind: 'vault-link', mark: '✓' }, reaches: true, lostAt: null, degraded: false, verdict,
  steps: [{ id: 'source', status: 'ok', summary: `Found for ${target}`, fix: null }],
}) as unknown as Explanation;

describe('Why this skill when the agent changes', () => {
  let http: HttpTestingController, fixture: ComponentFixture<Library>, host: HTMLElement;
  const settle = async () => { await fixture.whenStable(); await Promise.resolve(); await fixture.whenStable(); fixture.detectChanges(); };
  const agent = () => host.querySelector<HTMLSelectElement>('#explain-agent')!;
  const choose = async (id: string) => { agent().value = id; agent().dispatchEvent(new Event('change')); await settle(); };
  const ask = async () => { host.querySelector<HTMLButtonElement>('.explain button')!.click(); await settle(); };
  const verdicts = () => [...host.querySelectorAll('.explain h3')].map(h => h.textContent);

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    http = TestBed.inject(HttpTestingController);
    const store = TestBed.inject(Store);
    store.context.set({ readOnly: false, platform: 'win32', projects: [project] } as never);
    store.catalog.set(catalog); store.selectSkill('skill');
    fixture = TestBed.createComponent(Library); host = fixture.nativeElement;
    await settle();
  });
  afterEach(() => http.verify());

  it('never shows a result that was asked for another agent, when the agent changes before it arrives', async () => {
    await ask();
    const first = http.expectOne(URL('claude'));
    await choose('codex');
    first.flush(explanation('claude', 'Claude verdict'));
    await settle();
    expect(verdicts()).toEqual([]);
    expect(host.textContent).not.toContain('Found for claude');
    await choose('claude');
    expect(verdicts()).toEqual([]);
    // The control is free again, and a fresh ask for the new agent shows its own answer.
    await choose('codex'); await ask();
    http.expectOne(URL('codex')).flush(explanation('codex', 'Codex verdict'));
    await settle();
    expect(verdicts()).toEqual(['Codex verdict']);
  });

  it('clears a finished result when the agent changes, and does not bring it back', async () => {
    await ask();
    http.expectOne(URL('claude')).flush(explanation('claude', 'Claude verdict'));
    await settle();
    expect(verdicts()).toEqual(['Claude verdict']);
    await choose('codex');
    expect(verdicts()).toEqual([]);
    expect(host.textContent).not.toContain('Found for claude');
    await choose('claude');
    expect(verdicts()).toEqual([]);
  });
});
