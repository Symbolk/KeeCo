import Prism from 'prismjs';

// Prism's language components are UMD modules. Rolldown rewrites their free
// `Prism` references to this explicit global, so initialize it before those
// sibling modules execute in the lazy AgentPage chunk.
globalThis.Prism = Prism;

export default Prism;
