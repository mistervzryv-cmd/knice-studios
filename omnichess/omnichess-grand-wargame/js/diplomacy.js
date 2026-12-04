/**
 * OmniChess: Grand Wargame — Diplomacy, Treaties & AI Pact Evaluation
 * Handles:
 *   - 5-turn Non-Aggression Pacts (NAP) blocking mutual attacks
 *   - Early pact breaking penalty (-6 SP & 2-turn -2 SP/turn morale penalty)
 *   - Supply Transit Treaties (allowing BFS supply routing through allies)
 *   - Direct SP Tribute / Aid (3 SP or 5 SP)
 *   - Smart AI Diplomacy decision-making
 */

import { PIECE_DEFS } from './pieces.js';

export function createDiplomacyState() {
  return {
    pacts: {},           // "min-max" -> { type: 'nap', turnsLeft: 5, proposer: id }
    transit: {},         // "min-max" -> boolean
    moralePenalties: {}, // factionId -> { turnsLeft: number, penalty: number }
    affinity: {}         // "min-max" -> numeric goodwill score
  };
}

export function cloneDiplomacyState(dip) {
  if (!dip) return createDiplomacyState();
  return {
    pacts: Object.fromEntries(Object.entries(dip.pacts || {}).map(([k, v]) => [k, { ...v }])),
    transit: { ...(dip.transit || {}) },
    moralePenalties: Object.fromEntries(
      Object.entries(dip.moralePenalties || {}).map(([k, v]) => [k, { ...v }])
    ),
    affinity: { ...(dip.affinity || {}) }
  };
}

export function dipPairKey(a, b) {
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

export function hasActiveNAP(state, a, b) {
  if (a === b || !state.diplomacy) return false;
  const pact = state.diplomacy.pacts[dipPairKey(a, b)];
  return Boolean(pact && pact.turnsLeft > 0);
}

export function getNAPTurnsLeft(state, a, b) {
  if (a === b || !state.diplomacy) return 0;
  return state.diplomacy.pacts[dipPairKey(a, b)]?.turnsLeft || 0;
}

export function hasSupplyTransit(state, a, b) {
  if (a === b || !state.diplomacy) return false;
  return Boolean(state.diplomacy.transit[dipPairKey(a, b)]);
}

function getFactionStrength(state, factionId) {
  let score = 0;
  for (const p of state.pieces) {
    if (p.owner === factionId) score += PIECE_DEFS[p.type]?.value || 1;
  }
  return score;
}

export function shouldAIAcceptNAP(state, aiId, proposerId) {
  const living = state.factions.filter((f) => !f.eliminated);
  if (living.length <= 2) return false;

  const strengths = living.map((f) => ({ id: f.id, str: getFactionStrength(state, f.id) }));
  strengths.sort((a, b) => b.str - a.str);
  const leader = strengths[0];
  const aiStr = strengths.find((s) => s.id === aiId)?.str || 1;
  const propStr = strengths.find((s) => s.id === proposerId)?.str || 1;
  const affinity = state.diplomacy?.affinity[dipPairKey(aiId, proposerId)] || 0;

  // Reject if AI already dominates proposer overwhelmingly and has no external threat
  if (aiStr > propStr * 1.9 && leader.id === aiId && affinity < 3) return false;

  // Accept if both face a stronger leader, or goodwill is positive, or relative parity exists
  if (leader.id !== aiId && leader.id !== proposerId) return true;
  if (affinity >= 3 || propStr >= aiStr * 0.75) return true;
  return Math.random() < 0.45;
}

export function shouldAIAcceptTransit(state, aiId, proposerId) {
  if (hasActiveNAP(state, aiId, proposerId)) return true;
  const affinity = state.diplomacy?.affinity[dipPairKey(aiId, proposerId)] || 0;
  return affinity >= 2 || Math.random() < 0.4;
}

export function proposeNAP(state, fromId, toId) {
  if (!state.diplomacy) state.diplomacy = createDiplomacyState();
  const from = state.factions[fromId];
  const to = state.factions[toId];
  if (!from || !to || from.eliminated || to.eliminated || fromId === toId) {
    return { ok: false, error: 'Invalid factions.' };
  }
  const key = dipPairKey(fromId, toId);
  if (hasActiveNAP(state, fromId, toId)) {
    return { ok: false, error: 'NAP already active.' };
  }

  if (to.isAI && !shouldAIAcceptNAP(state, toId, fromId)) {
    return { ok: false, rejected: true, message: `${to.name} declined the Non-Aggression Pact.` };
  }

  state.diplomacy.pacts[key] = { type: 'nap', turnsLeft: 5, proposer: fromId };
  state.diplomacy.affinity[key] = (state.diplomacy.affinity[key] || 0) + 2;
  return {
    ok: true,
    message: `${from.name} & ${to.name} signed a 5-turn Non-Aggression Pact.`
  };
}

export function breakNAP(state, breakerId, targetId) {
  if (!state.diplomacy) return { ok: false, error: 'No diplomacy state.' };
  const key = dipPairKey(breakerId, targetId);
  if (!hasActiveNAP(state, breakerId, targetId)) {
    return { ok: false, error: 'No active NAP to break.' };
  }
  const breaker = state.factions[breakerId];
  const target = state.factions[targetId];
  delete state.diplomacy.pacts[key];
  delete state.diplomacy.transit[key];

  // Early betrayal penalty: 6 SP immediate + 2-turn -2 SP morale penalty
  breaker.sp = Math.max(-3, breaker.sp - 6);
  state.diplomacy.moralePenalties[breakerId] = { turnsLeft: 2, penalty: 2 };
  state.diplomacy.affinity[key] = (state.diplomacy.affinity[key] || 0) - 6;

  return {
    ok: true,
    message: `${breaker.name} broke NAP with ${target.name}! (-6 SP & 2-turn -2 SP morale penalty)`
  };
}

export function proposeSupplyTransit(state, fromId, toId) {
  if (!state.diplomacy) state.diplomacy = createDiplomacyState();
  const from = state.factions[fromId];
  const to = state.factions[toId];
  if (!from || !to || from.eliminated || to.eliminated || fromId === toId) {
    return { ok: false, error: 'Invalid factions.' };
  }
  const key = dipPairKey(fromId, toId);
  if (state.diplomacy.transit[key]) {
    delete state.diplomacy.transit[key];
    return { ok: true, message: `Supply Transit Treaty ended between ${from.name} & ${to.name}.` };
  }
  if (to.isAI && !shouldAIAcceptTransit(state, toId, fromId)) {
    return { ok: false, rejected: true, message: `${to.name} declined Supply Transit.` };
  }
  state.diplomacy.transit[key] = true;
  state.diplomacy.affinity[key] = (state.diplomacy.affinity[key] || 0) + 1;
  return {
    ok: true,
    message: `${from.name} & ${to.name} established a Supply Transit Treaty.`
  };
}

export function sendTribute(state, fromId, toId, amount) {
  if (!state.diplomacy) state.diplomacy = createDiplomacyState();
  const from = state.factions[fromId];
  const to = state.factions[toId];
  if (!from || !to || from.eliminated || to.eliminated || fromId === toId) {
    return { ok: false, error: 'Invalid factions.' };
  }
  if (from.sp < amount) {
    return { ok: false, error: `Requires ${amount} SP.` };
  }
  from.sp -= amount;
  to.sp = Math.min(to.maxSp, to.sp + amount);
  const key = dipPairKey(fromId, toId);
  state.diplomacy.affinity[key] = (state.diplomacy.affinity[key] || 0) + Math.ceil(amount / 2);
  return {
    ok: true,
    message: `${from.name} sent ${amount} SP tribute to ${to.name}.`
  };
}

/**
 * Decrements NAP durations by 1 at the end of each full turn cycle.
 */
export function tickDiplomacyRound(state) {
  if (!state.diplomacy) return [];
  const expired = [];
  for (const [key, pact] of Object.entries(state.diplomacy.pacts)) {
    pact.turnsLeft--;
    if (pact.turnsLeft <= 0) {
      delete state.diplomacy.pacts[key];
      const [a, b] = key.split('-').map(Number);
      expired.push({ a, b });
    }
  }
  return expired;
}

/**
 * Lightweight AI diplomatic initiative evaluated once per turn in 3-8P games.
 */
export function runAIDiplomacyTurn(state, aiId) {
  const living = state.factions.filter((f) => !f.eliminated);
  if (living.length <= 2) return null;
  const aiFaction = state.factions[aiId];
  if (!aiFaction || aiFaction.eliminated) return null;

  // 15% chance per AI turn to propose a pact or send aid to an ally facing the match leader
  if (Math.random() > 0.16) return null;

  const strengths = living.map((f) => ({ id: f.id, str: getFactionStrength(state, f.id) }));
  strengths.sort((a, b) => b.str - a.str);
  const leaderId = strengths[0].id;
  if (leaderId === aiId) return null;

  const candidates = living.filter(
    (f) => f.id !== aiId && f.id !== leaderId && !hasActiveNAP(state, aiId, f.id)
  );
  if (candidates.length > 0) {
    const target = candidates[Math.floor(Math.random() * candidates.length)];
    if (!target.isAI) return null; // Avoid surprising humans without prompt, or propose cleanly to other AIs
    const res = proposeNAP(state, aiId, target.id);
    if (res.ok) {
      proposeSupplyTransit(state, aiId, target.id);
      return res.message;
    }
  }

  // Or send 3 SP aid to a NAP ally if rich
  if (state.rules.logistics && aiFaction.sp >= 18) {
    const ally = living.find((f) => f.id !== aiId && hasActiveNAP(state, aiId, f.id) && f.sp < 8);
    if (ally) {
      const res = sendTribute(state, aiId, ally.id, 3);
      if (res.ok) return res.message;
    }
  }
  return null;
}
