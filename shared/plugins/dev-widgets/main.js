// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Coding agents and builds (docs/plugins-proposal.md, 2.1, Wave 2): the Deck's Coding agents, Agent usage
// and Build status widgets, as a bundled plugin, on by default. It fills deck.state's agents and builds,
// the same as before the move, so the phones draw these widgets as they did (ctx.deck, shared/deck-ext.js).
//   Only while a widget shows them: the agents' own session files (./agents.js), read when they change,
//   and GitHub at most every 90 s (30 s with a token). A Build widget's tap opens its latest run here.
// Its GitHub token comes from settings.deckGitHub the first time (migrate; it stays sealed).
'use strict';

const A = require('./agents.js');

const MAX_REPOS = 6;

exports.migrate = (old, { unseal } = {}) => ({ githubToken: unseal && old && old.deckGitHub ? unseal(old.deckGitHub) : '' });

exports.activate = (ctx, { agentsOf = A.Agents, build = A.build } = {}) => {
  let agents = null; // made on first use
  const token = () => ctx.settings().githubToken || '';
  const repos = (widgets) => [...new Map(widgets.filter((w) => w.what === 'build' && w.repo).map((w) => [`${w.repo}#${w.branch}`, w])).values()].slice(0, MAX_REPOS);

  ctx.deck.state('agents', {
    want: ({ widgets }) => widgets.some((w) => w.what === 'agents' || w.what === 'quota'),
    get: ({ widgets }) => (agents || (agents = agentsOf()))({ quota: widgets.some((w) => w.what === 'quota') }),
  });
  ctx.deck.state('builds', {
    want: ({ widgets }) => repos(widgets).length > 0,
    get: async ({ widgets }) => (await Promise.all(repos(widgets).map((w) => build(w.repo, w.branch, token()).catch(() => null)))).filter(Boolean),
  });
  ctx.deck.widget('build', {
    run: async (a) => {
      if (!a.repo) return undefined;
      const b = await build(a.repo, a.branch, token()).catch(() => null);
      return ctx.open(b && b.url ? b.url : `https://github.com/${a.repo}/actions`);
    },
  });
  ctx.onSettings(() => ctx.deck.refresh()); // a token now: a private repository's runs
};
