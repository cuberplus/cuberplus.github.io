import { useEffect, useId, useRef, useState } from 'react';
import Navigation, { Footer } from '@cuberplus/navigation';
import { algorithms, categories, type Category } from './algorithms';
import caseImages from './caseImages.json';
import { CATALOG_CHANGED, getAlgorithms, readCustomAlgorithms, saveCustomAlgorithms } from './customAlgorithms';
import CaseImage, { CategoryImage, usePreloadCaseImages } from './CaseImage';
import { caseGroupPath, compareCases } from './caseGroups';
import DatabaseGroups from './DatabaseGroups';
import { favoriteId, useAlgorithmPreferences } from './favorites';
import { formatAlgorithm } from './formatAlgorithm';
import { caseKeyLabel, caseLabel, caseNumber } from './caseLabels';
import { AlgorithmNotification, DiscoverAlgorithms, type AlgorithmNotice } from './DiscoverAlgorithms';
import './database.css';
import { TOOLTIPS } from '../../shared/tooltips';
import AlgorithmActions from './AlgorithmActions';
import { InfoTip } from '../../shared/Components/InfoTip';

const categoryNames: Record<Category, string> = {
  F2L: 'First Two Layers', AF2L: 'First Two Layers - Advanced', OF2L: 'First Two Layers - Other',
  OLL: 'Orient Last Layer', PLL: 'Permute Last Layer',
  COLL: 'Corners of Last Layer', WV: 'Winter Variation', SV: 'Summer Variation',
  VLS: 'Valk Last Slot', ZBLL: 'Zborowski-Bruchem Last Layer', ZBLS: 'Zborowski-Bruchem Last Slot',
  OLLCP: 'Orient Last Layer + Permute Corners', Patterns: 'Patterns',
};
const categoryName = (category: Category) => category === 'Patterns' ? category : `${category} (${categoryNames[category]})`;
const categoryDescriptions: Record<Category, string> = {
  F2L: 'Solves a first-two-layer corner/edge pair.',
  AF2L: 'Advanced solutions for inserting an F2L corner/edge pair.',
  OF2L: 'Additional F2L pair cases and alternative insertions.',
  OLL: 'Orients the last layer while keeping F2L solved.',
  PLL: 'Permutes the last layer to finish the cube.',
  Patterns: 'Creates decorative patterns from a solved cube.',
  COLL: 'Solves last-layer corners and preserves edge orientation; only edge permutation remains.',
  WV: 'Inserts the final F2L pair and orients the last layer when its edges are already oriented.',
  SV: "Inserts the final F2L pair from the R U R' case and orients the last layer, preserving edge orientation.",
  VLS: 'Inserts the final F2L pair and orients the entire last layer.',
  ZBLL: 'Solves the entire last layer when its edges are already oriented.',
  ZBLS: 'Inserts the final F2L pair and orients the last-layer edges.',
  OLLCP: 'Orients the last layer and solves its corners; only edge permutation remains.',
};
export default function Database({ caseKey }: { caseKey?: string } = {}) {
  usePreloadCaseImages();
  const groupId = useId();
  const [catalog, setCatalog] = useState(getAlgorithms);
  const currentCatalog = useRef(catalog); currentCatalog.current = catalog;
  const { favorites, unlearn, setFavorites, setUnlearn, error } = useAlgorithmPreferences();
  const [open, setOpen] = useState<Set<string>>(() => new Set([(caseKey ?? location.hash.slice(1)).split('-')[0]]));
  const [collapsedSearchGroups, setCollapsedSearchGroups] = useState<Set<string>>(() => new Set());
  const [expandedCases, setExpandedCases] = useState<Set<string>>(() => new Set());
  const [openProperties, setOpenProperties] = useState<Set<string>>(() => {
    const key = caseKey ?? location.hash.slice(1), entry = catalog.find(entry => `${entry.category}-${entry.id}` === key);
    return new Set(entry ? caseGroupPath(entry).map(property => `${entry.category}:${property}`) : []);
  });
  const [linked, setLinked] = useState(() => location.hash.slice(1));
  const [adding, setAdding] = useState(false), [category, setCategory] = useState<Category>('F2L');
  const [notice, setNotice] = useState<AlgorithmNotice | null>(null);
  const [actions, setActions] = useState<{ caseKey: string; label: string; algorithm: string } | null>(null);
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<Category | ''>('');
  const [caseId, setCaseId] = useState('1'), [algorithm, setAlgorithm] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  const customAlgorithms = readCustomAlgorithms();
  const entries = catalog.map(entry => ({ ...entry, ...caseImages[`${entry.category}-${entry.id}` as keyof typeof caseImages] }));
  const tokens = search.toLowerCase().replace(/-/g, ' ').trim().split(/\s+/).filter(Boolean);
  const favoritesOnly = tokens.some(token => /^favorites?$/.test(token)), finding = !!search.trim();
  const query = tokens.filter(token => !/^favorites?$/.test(token));
  const pllCase = query.join(' ').match(/^(?:pll\s+([a-z]+)|([a-z]+)\s+perm(?:utation)?)$/)?.slice(1).find(Boolean);
  const matches = entries.filter(entry => caseKey ? `${entry.category}-${entry.id}` === caseKey :
    (!selectedCategory || (selectedCategory === 'F2L' ? entry.category.endsWith('F2L') : entry.category === selectedCategory)) &&
    (!pllCase || entry.category === 'PLL' && entry.id.toLowerCase().startsWith(pllCase)) &&
    (!favoritesOnly || entry.options.some(algorithm => favorites.has(favoriteId(entry, algorithm)))) &&
    query.every(token => `${categoryName(entry.category)} ${caseLabel(entry)} ${entry.category === 'PLL' ? 'perm permutation' : ''} ${caseGroupPath(entry).join(' ')} ${entry.options.join(' ')}`.toLowerCase().includes(token)));
  useEffect(() => {
    const refresh = () => setCatalog(getAlgorithms());
    window.addEventListener(CATALOG_CHANGED, refresh); window.addEventListener('storage', refresh);
    refresh();
    return () => { window.removeEventListener(CATALOG_CHANGED, refresh); window.removeEventListener('storage', refresh); };
  }, []);
  useEffect(() => {
    if (caseKey) return;
    function revealCase() {
      const key = location.hash.slice(1);
      if (!currentCatalog.current.some(entry => `${entry.category}-${entry.id}` === key)) return;
      setLinked(key); setOpen(previous => new Set([...previous, key.split('-')[0]]));
      setSearch(''); setSelectedCategory('');
      const entry = currentCatalog.current.find(entry => `${entry.category}-${entry.id}` === key)!;
      setOpenProperties(previous => new Set([...previous, ...caseGroupPath(entry).map(property => `${entry.category}:${property}`)]));
    }
    revealCase();
    window.addEventListener('hashchange', revealCase);
    return () => window.removeEventListener('hashchange', revealCase);
  }, [caseKey]);
  useEffect(() => { if (!caseKey && linked) document.getElementById(linked)?.scrollIntoView({ block: 'start' }); }, [linked, open, caseKey]);
  function toggleFavorite(id: string) {
    const next = new Set(favorites);
    if (next.has(id)) next.delete(id); else next.add(id);
    setFavorites(next);
  }
  function deleteAlgorithm(key: string, algorithm: string) {
    try {
      const custom = readCustomAlgorithms(), id = `${key}:${algorithm}`;
      custom[key] = (custom[key] ?? []).filter(saved => saved !== algorithm);
      if (!custom[key].length) delete custom[key];
      saveCustomAlgorithms(custom);
      if (favorites.has(id)) setFavorites(new Set([...favorites].filter(saved => saved !== id)));
      if (unlearn.has(id)) setUnlearn(new Set([...unlearn].filter(saved => saved !== id)));
      setMessage('Algorithm deleted.');
    } catch { setMessage('Algorithm could not be deleted.'); }
  }
  function removeCustomAlgorithms() {
    if (busy || !window.confirm('Remove all custom algorithms? Built-in algorithms will be kept. This cannot be undone.')) return;
    try {
      const removed = new Set(Object.entries(readCustomAlgorithms()).flatMap(([key, options]) =>
        options.filter(algorithm => !algorithms.find(entry => `${entry.category}-${entry.id}` === key)?.options.includes(algorithm)).map(algorithm => `${key}:${algorithm}`)));
      saveCustomAlgorithms({});
      setFavorites(new Set([...favorites].filter(id => !removed.has(id))));
      setUnlearn(new Set([...unlearn].filter(id => !removed.has(id))));
      setMessage('All custom algorithms removed.');
    } catch { setMessage('Custom algorithms could not be removed.'); }
  }
  async function revalidateCustomAlgorithms() {
    if (busy) return;
    setBusy(true); setMessage('');
    try {
      const [{ loadCube }, { validateUserAlgorithm }] = await Promise.all([
        import('../../timer/src/Core/puzzle'), import('../../timer/src/Analysis/favoriteAlgorithms'),
      ]);
      const cube = await loadCube(), failures: string[] = [];
      let total = 0;
      for (const [key, options] of Object.entries(readCustomAlgorithms())) {
        const entry = algorithms.find(entry => `${entry.category}-${entry.id}` === key);
        for (const algorithm of options) {
          total++;
          try { if (!entry) throw new Error('Case no longer exists.'); validateUserAlgorithm(entry, algorithm, cube); }
          catch { failures.push(`${entry ? caseKeyLabel(key).replace(' ', '-') : key}: ${algorithm}`); }
        }
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      setMessage(failures.length ? `${total - failures.length} of ${total} custom algorithms valid. Failed: ${failures.join('; ')}. No algorithms were removed.` : `All ${total} custom algorithms validated against the engine.`);
    } catch (failure) { setMessage(failure instanceof Error ? failure.message : 'Validation failed.'); }
    finally { setBusy(false); }
  }
  async function addAlgorithm() {
    if (busy) return;
    setBusy(true); setMessage('');
    try {
      const [{ loadCube }, { validateUserAlgorithm }] = await Promise.all([
        import('../../timer/src/Core/puzzle'), import('../../timer/src/Analysis/favoriteAlgorithms'),
      ]);
      const entry = catalog.find(entry => entry.category === category && entry.id === caseId)!;
      const canonical = validateUserAlgorithm(entry, algorithm, await loadCube());
      if (entry.options.includes(canonical)) { setMessage('This algorithm is already in the database.'); return; }
      const custom = readCustomAlgorithms(), key = `${category}-${caseId}`;
      custom[key] = [...(custom[key] ?? []), canonical];
      saveCustomAlgorithms(custom); setAlgorithm(''); setMessage('Algorithm added.');
      setOpen(previous => new Set([...previous, category])); setLinked(key);
      setOpenProperties(previous => new Set([...previous, ...caseGroupPath(entry).map(property => `${category}:${property}`)]));
      setExpandedCases(previous => new Set([...previous, key]));
    } catch (failure) { setMessage(failure instanceof Error ? failure.message : 'Algorithm could not be saved.'); }
    finally { setBusy(false); }
  }
  return <div className="cuberplus-page database-page">
    {!caseKey && <header className="cuberplus-header"><Navigation current="database" /></header>}
    <main className="container py-4 database-main">
      {!caseKey && <><div className="database-heading"><h1 className="route-heading mb-0">Algorithm database</h1>
        <span className="text-secondary small">{favorites.size} favorites</span>
      </div>
      <section className="database-finder" aria-label="Find algorithms">
        <label htmlFor="algorithm-search">Search cases or algorithms<input id="algorithm-search" className="form-control" type="search" autoCorrect="off" autoCapitalize="off" spellCheck={false} placeholder="e.g. PLL-T, favorite, R U R'" value={search} onChange={event => {
          setSearch(event.target.value); setCollapsedSearchGroups(new Set());
        }} /></label>
        <div className="d-flex align-items-center gap-3">
          <nav className="d-flex flex-wrap gap-2" aria-label="Algorithm categories">{categories.filter(value => value !== 'AF2L' && value !== 'OF2L').map(value => <button key={value} className={`btn btn-sm ${selectedCategory === value ? 'btn-primary' : 'btn-outline-secondary'}`} aria-pressed={selectedCategory === value} onClick={() => { setSelectedCategory(selectedCategory === value ? '' : value); setOpen(new Set(categories.filter(category => value === 'F2L' ? category.endsWith('F2L') : category === value))); }}>{value}</button>)}</nav>
          <p aria-live="polite" className="small text-secondary mb-0">{matches.length} matching cases{!matches.length ? '. Try another search or clear the filters.' : ''}</p>
        </div>
        {(finding || selectedCategory) && <button className="btn btn-sm btn-outline-secondary" onClick={() => { setSearch(''); setSelectedCategory(''); }}>Clear filters</button>}
      </section>
      <details className="database-tools">
        <summary>Algorithm tools</summary>
        <div className="database-tool-groups">
        <section><h3 className="h6">Your algorithms</h3>
          <div className="d-flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} aria-expanded={adding} onClick={() => setAdding(value => !value)}>Add your own algorithm</button>
          <button type="button" className="btn btn-outline-secondary btn-sm" disabled={busy || !Object.values(customAlgorithms).some(options => options.length)} onClick={() => void revalidateCustomAlgorithms()}>Re-validate all custom algorithms</button>
          <button type="button" className="btn btn-outline-danger btn-sm" disabled={busy || !Object.values(customAlgorithms).some(options => options.length)} onClick={removeCustomAlgorithms}>Remove all custom algorithms</button>
          </div>
        </section>
        <section><h3 className="h6">From your solves</h3>
          <div className="d-flex flex-wrap gap-2"><DiscoverAlgorithms notify={setNotice} /><DiscoverAlgorithms learn notify={setNotice} /></div>
        </section>
        <section><h3 className="h6">Reset favorites</h3>
        <button type="button" className="btn btn-outline-danger btn-sm" disabled={!favorites.size} onClick={() => {
          if (window.confirm('Un-favorite all algorithms? Your algorithms and Unlearn selections will be kept.')) setFavorites(new Set());
        }}>Un-Favorite All</button>
        </section></div>
      </details></>}
      {adding && <form className="card p-3 mb-3" onSubmit={event => { event.preventDefault(); void addAlgorithm(); }}>
        <div className="d-flex justify-content-between align-items-center mb-2">
          <h3 className="h5 mb-0">Add your own algorithm</h3>
          <button type="button" className="btn-close" aria-label="Close add algorithm" onClick={() => { setAdding(false); setMessage(''); }} />
        </div>
        <label>Algorithm group<select className="form-select" value={category} onChange={event => {
          const next = event.target.value as Category; setCategory(next); setCaseId(catalog.find(entry => entry.category === next)!.id);
        }}>{categories.map(category => <option key={category} value={category}>{categoryName(category)}</option>)}</select></label>
        <label className="mt-2">Case<select className="form-select" value={caseId} onChange={event => setCaseId(event.target.value)}>
          {catalog.filter(entry => entry.category === category).sort((a, b) => category === 'OF2L' ? compareCases(a, b) : 0)
            .map(entry => <option key={entry.id} value={entry.id}>{caseNumber(entry)}</option>)}
        </select></label>
        <label className="mt-2">Algorithm<input className="form-control" required maxLength={1000} value={algorithm} onChange={event => setAlgorithm(event.target.value)} /></label>
        <button className="btn btn-primary mt-3" disabled={busy}>{busy ? 'Adding...' : 'Add algorithm'}</button>
      </form>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      {categories.filter(category => matches.some(entry => entry.category === category)).map(category => {
        const expanded = finding ? !collapsedSearchGroups.has(category) : open.has(category);
        const titleId = `${groupId}-${category}-title`, contentId = `${groupId}-${category}-cases`;
        return <section className={`card database-group${category === 'Patterns' ? ' database-group--section-end' : ''}`} key={category} aria-labelledby={titleId}>
        <h2 className="database-group-heading">
          <button type="button" className="database-group-toggle" aria-label={categoryName(category)} aria-expanded={expanded} aria-controls={contentId}
            onClick={() => (finding ? setCollapsedSearchGroups : setOpen)(previous => {
              const next = new Set(previous); if (next.has(category)) next.delete(category); else next.add(category); return next;
            })}>
            <CategoryImage category={category} />
            <span className="database-category-title" id={titleId}>{category}{category !== 'Patterns' && <> <small>({categoryNames[category]})</small></>}</span>
          </button>
          <span className="database-group-help"><InfoTip>{categoryDescriptions[category]}</InfoTip></span>
          <span className="database-count">{matches.filter(entry => entry.category === category).length} cases</span>
        </h2>
        <div className="database-group-content" id={contentId} hidden={!expanded}>
          {expanded && <DatabaseGroups entries={matches.filter(entry => entry.category === category).sort(compareCases)}
            expanded={!!caseKey || finding} open={openProperties} onToggle={(key, expanded) => setOpenProperties(previous => {
              if (previous.has(key) === expanded) return previous;
              const next = new Set(previous); if (expanded) next.add(key); else next.delete(key); return next;
            })}>{entry => {
            const key = `${category}-${entry.id}`;
            const builtInOptions = algorithms.find(base => base.category === category && base.id === entry.id)!.options;
            const options = entry.options.map((algorithm, index) => ({ algorithm, index }))
              .filter(({ algorithm }) => !favoritesOnly || favorites.has(favoriteId(entry, algorithm)))
              .sort((a, b) => {
                const rank = (index: number) => entry.featured?.includes(entry.options[index]) ? entry.featured.indexOf(entry.options[index]) : 3;
                return rank(a.index) - rank(b.index) || Number(favorites.has(favoriteId(entry, b.algorithm))) - Number(favorites.has(favoriteId(entry, a.algorithm)));
              });
            const label = caseLabel(entry);
            return <article className={`database-case${category.endsWith('F2L') ? ' database-case--f2l' : ''}${linked === key ? ' database-case--linked' : ''}`} id={key} key={key} aria-label={label}>
              {entry.facelets ? <CaseImage {...entry} /> : <div className="database-case-image" />}
              <div className="database-algorithms">
                <h3>{entry.name ?? label}</h3>
                {entry.source && Object.keys(entry.roles ?? {}).length < 3 && <p className="small text-secondary">Engine-generated choices pending</p>}
                {options.slice(0, expandedCases.has(key) ? undefined : 3).map(({ algorithm, index }) => {
                  const id = favoriteId(entry, algorithm), favorite = favorites.has(id), featured = entry.featured?.indexOf(algorithm) ?? -1;
                  const custom = customAlgorithms[key]?.includes(algorithm) && !builtInOptions.includes(algorithm);
                  return <div className={`database-algorithm${custom ? ' database-algorithm--custom' : ''}`} key={algorithm}>
                    <button className="database-star" type="button" aria-pressed={favorite}
                      aria-label={`${favorite ? 'Unfavorite' : 'Favorite'} ${label} algorithm ${index + 1}`}
                      onClick={() => toggleFavorite(id)} title={favorite ? TOOLTIPS.database.favoriteAction : TOOLTIPS.database.favoriteActionAlternative}>
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9Z" /></svg>
                    </button>
                    {custom && <button className="database-delete" type="button"
                      aria-label={`Delete ${label} algorithm ${index + 1}`} title={TOOLTIPS.database.deleteYourAlgorithm}
                      onClick={() => deleteAlgorithm(key, algorithm)}>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" /></svg>
                    </button>}
                    <button className="database-unlearn" type="button" aria-pressed={unlearn.has(id)}
                      aria-label={`${unlearn.has(id) ? 'Keep' : 'Unlearn'} ${label} algorithm ${index + 1}`}
                      title={unlearn.has(id) ? TOOLTIPS.database.unlearnAction : TOOLTIPS.database.unlearnActionAlternative}
                      onClick={() => { const next = new Set(unlearn); if (next.has(id)) next.delete(id); else next.add(id); setUnlearn(next); }}>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m6 18 12-12" /></svg>
                    </button>
                    <p>{Object.entries(entry.roles ?? {}).filter(([, value]) => value === algorithm).map(([role]) => <span key={role} className="badge text-bg-secondary me-2">{role}</span>)}{featured >= 0 && <span className="badge text-bg-secondary me-2">{['Alternate', 'R/U Preferred', 'Alternative'][featured]}</span>}<button type="button" className="database-algorithm-choice"
                      aria-haspopup="dialog" aria-label={`${algorithm}: ${label} algorithm ${index + 1} actions`}
                      onClick={() => setActions({ caseKey: key, label, algorithm })}>{formatAlgorithm(algorithm)}</button></p>
                  </div>;
                })}
                {options.length > 3 && <button type="button" className="btn btn-outline-secondary btn-sm mt-2"
                  aria-expanded={expandedCases.has(key)}
                  aria-label={`${expandedCases.has(key) ? 'Show fewer' : 'Show all'} ${label} algorithms`}
                  onClick={() => setExpandedCases(previous => {
                    const next = new Set(previous); if (next.has(key)) next.delete(key); else next.add(key); return next;
                  })}>
                  {expandedCases.has(key) ? 'Show fewer' : `Show all ${options.length} algorithms`}
                </button>}
              </div>
            </article>;
          }}</DatabaseGroups>}
        </div>
      </section>;
      })}
      <AlgorithmNotification notice={notice} close={() => setNotice(null)} />
      {actions && <AlgorithmActions {...actions} close={() => setActions(null)} />}
    </main>
    {!caseKey && <Footer />}
  </div>;
}
