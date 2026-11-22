"""Transactional reservation ledger. Unknown provider outcomes keep their reservation.

Token/credit reservations require caller-supplied upper bounds; this ledger is
not a substitute for provider enforcement. Missing or excessive actual usage is
recorded honestly and blocks further admission rather than inventing savings.
"""
import json
import sqlite3
from contextlib import contextmanager
from pathlib import Path


class BudgetError(RuntimeError):
    pass


class Budget:
    def __init__(self, filename, *, max_rollouts, max_improvers, max_tokens, max_credit_units):
        limits = dict(rollouts=max_rollouts, improvers=max_improvers, tokens=max_tokens, credit_units=max_credit_units)
        if any(type(v) is not int or v < 0 for v in limits.values()):
            raise BudgetError('NONNEGATIVE_INTEGER_LIMITS_REQUIRED')
        Path(filename).parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(filename, timeout=5, isolation_level=None)
        try:
            self.db.execute('PRAGMA busy_timeout=5000')
            with self.transaction():
                self.db.execute('CREATE TABLE IF NOT EXISTS metadata (id INTEGER PRIMARY KEY CHECK(id=1), limits TEXT NOT NULL)')
                self.db.execute('CREATE TABLE IF NOT EXISTS operations (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, kind TEXT NOT NULL, tokens INTEGER NOT NULL, credits INTEGER NOT NULL, state TEXT NOT NULL, actual_tokens INTEGER, actual_credits INTEGER)')
                encoded = json.dumps(limits, sort_keys=True)
                row = self.db.execute('SELECT limits FROM metadata WHERE id=1').fetchone()
                if row and row[0] != encoded:
                    raise BudgetError('BUDGET_IDENTITY_MISMATCH')
                self.db.execute('INSERT OR IGNORE INTO metadata VALUES (1,?)', (encoded,))
        except BaseException:
            self.db.close()
            raise
        self.limits = limits

    @contextmanager
    def transaction(self):
        self.db.execute('BEGIN IMMEDIATE')
        try:
            yield
        except BaseException:
            self.db.execute('ROLLBACK')
            raise
        else:
            self.db.execute('COMMIT')

    def close(self):
        self.db.close()

    def operation(self, operation_id):
        row = self.db.execute('SELECT id,fingerprint,kind,tokens,credits,state,actual_tokens,actual_credits FROM operations WHERE id=?', (operation_id,)).fetchone()
        return None if row is None else dict(zip(('id','fingerprint','kind','tokens','credits','state','actual_tokens','actual_credits'), row))

    def totals(self):
        rows = self.db.execute('SELECT kind,tokens,credits,state,actual_tokens,actual_credits FROM operations WHERE state != ?', ('cancelled_before_send',)).fetchall()
        return {'rollouts': sum(r[0] == 'rollout' for r in rows), 'improvers': sum(r[0] == 'improver' for r in rows),
                'tokens': sum(r[4] if r[4] is not None else r[1] for r in rows),
                'credit_units': sum(r[5] if r[5] is not None else r[2] for r in rows),
                'overrun': any(r[3] == 'overrun' for r in rows)}

    def reserve(self, operation_id, fingerprint, *, kind='rollout', tokens, credit_units):
        if (not isinstance(operation_id, str) or not operation_id or len(operation_id) > 200
                or not isinstance(fingerprint, str) or len(fingerprint) != 64
                or any(c not in '0123456789abcdef' for c in fingerprint)
                or kind not in ('rollout', 'improver')
                or any(type(v) is not int or v < 0 for v in (tokens, credit_units))):
            raise BudgetError('INVALID_RESERVATION')
        with self.transaction():
            previous = self.operation(operation_id)
            if previous:
                if any(previous[k] != v for k,v in {'fingerprint':fingerprint,'kind':kind,'tokens':tokens,'credits':credit_units}.items()):
                    raise BudgetError('OPERATION_IDENTITY_MISMATCH')
                return {'admitted': False, 'existing': previous}
            total = self.totals()
            if total['overrun']:
                raise BudgetError('PREVIOUS_USAGE_OVERRUN')
            candidate = {**total, kind + 's': total[kind + 's'] + 1,
                         'tokens': total['tokens'] + tokens, 'credit_units': total['credit_units'] + credit_units}
            if any(candidate[k] > v for k,v in self.limits.items()):
                raise BudgetError('BUDGET_EXHAUSTED')
            self.db.execute('INSERT INTO operations VALUES (?,?,?,?,?,?,NULL,NULL)',
                            (operation_id, fingerprint, kind, tokens, credit_units, 'reserved'))
            return {'admitted': True, 'existing': None}

    def mark_dispatched(self, operation_id):
        """Commit before any provider call. A crash thereafter keeps the reserve."""
        with self.transaction():
            operation = self.operation(operation_id)
            if operation is None:
                raise BudgetError('UNKNOWN_OPERATION')
            if operation['state'] != 'reserved':
                raise BudgetError('OPERATION_ALREADY_DISPATCHED_OR_FINAL')
            self.db.execute('UPDATE operations SET state=? WHERE id=?', ('dispatched', operation_id))
            return self.operation(operation_id)

    def settle(self, operation_id, *, tokens=None, credit_units=None, sent=True):
        if type(sent) is not bool or any(v is not None and (type(v) is not int or v < 0) for v in (tokens, credit_units)):
            raise BudgetError('INVALID_USAGE')
        with self.transaction():
            operation = self.operation(operation_id)
            if operation is None:
                raise BudgetError('UNKNOWN_OPERATION')
            if operation['state'] == 'cancelled_before_send':
                if not sent and tokens in (None, 0) and credit_units in (None, 0):
                    return operation
                raise BudgetError('ALREADY_SETTLED')
            if not sent:
                if operation['state'] != 'reserved' or tokens not in (None,0) or credit_units not in (None,0):
                    raise BudgetError('CANNOT_CANCEL_POSSIBLY_SENT_OPERATION')
                state, tokens, credit_units = 'cancelled_before_send', 0, 0
            else:
                # Supplied dimensions are final totals, not streaming deltas.
                # Missing follow-up fields cannot erase previously known usage.
                for supplied, known in ((tokens, operation['actual_tokens']), (credit_units, operation['actual_credits'])):
                    if supplied is not None and known is not None and supplied != known:
                        raise BudgetError('CONFLICTING_USAGE_EVIDENCE')
                tokens = operation['actual_tokens'] if tokens is None else tokens
                credit_units = operation['actual_credits'] if credit_units is None else credit_units
                state = 'unknown' if tokens is None or credit_units is None else 'settled'
            if (tokens is not None and tokens > operation['tokens']) or (credit_units is not None and credit_units > operation['credits']):
                state = 'overrun'
            self.db.execute('UPDATE operations SET state=?,actual_tokens=?,actual_credits=? WHERE id=?',
                            (state,tokens,credit_units,operation_id))
            return self.operation(operation_id)
