// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Tests for windows/firewall.js interpret(): a domain network's category is
// DomainAuthenticated (Get-NetConnectionProfile) while a firewall rule's profile for it is
// Domain (Get-NetFirewallRule), so the two names must be read as the same profile.
// Run with: node --test windows/test/firewall.test.js
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { interpret } = require('../firewall');

const corp = { alias: 'Corp', index: 1, category: 'DomainAuthenticated', ipv4: 'Internet' };
const rule = (action, profile) => ({ enabled: 'True', action, profile, protocol: 'Any' });
const read = (rules, networks = [corp]) => interpret({ rules, networks, readable: true, admin: true });

test('a Domain allow rule covers a domain network', () => {
  const r = read([rule('Allow', 'Domain')]);
  assert.equal(r.covered, true);
  assert.equal(r.ok, true);
});

test('a Domain, Private allow rule covers a domain network', () => {
  assert.equal(read([rule('Allow', 'Domain, Private')]).ok, true);
});

test('a Domain block rule blocks on a domain network, over an Any allow', () => {
  const r = read([rule('Allow', 'Any'), rule('Block', 'Domain')]);
  assert.equal(r.blocked, true);
  assert.equal(r.ok, false);
});

test('a Private-only allow still does not cover a domain network', () => {
  const r = read([rule('Allow', 'Private')]);
  assert.equal(r.covered, false);
  assert.equal(r.ok, false);
});

test('a Private network is unchanged', () => {
  const home = { alias: 'Home', index: 2, category: 'Private', ipv4: 'Internet' };
  assert.equal(read([rule('Allow', 'Private')], [home]).ok, true);
  assert.equal(read([rule('Allow', 'Any'), rule('Block', 'Private')], [home]).blocked, true);
});
