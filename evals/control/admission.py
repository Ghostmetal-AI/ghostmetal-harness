"""Runner admission. Unknown provider usage retains the caller's full reserve."""
import json
from pathlib import Path
from .budget import Budget, BudgetError
from .identity import run_identity


def read_policy(filename):
    value = json.loads(Path(filename).read_text(encoding='utf-8'))
    if not isinstance(value, dict) or set(value) != {'schema', 'limits', 'reservation', 'model', 'settings'} or value['schema'] != 1:
        raise BudgetError('EXPLICIT_BUDGET_POLICY_REQUIRED')
    if set(value['limits']) != {'max_rollouts', 'max_improvers', 'max_tokens', 'max_credit_units'}:
        raise BudgetError('INVALID_BUDGET_LIMIT_FIELDS')
    if set(value['reservation']) != {'tokens', 'credit_units'} or any(type(v) is not int or v <= 0 for v in value['reservation'].values()):
        raise BudgetError('POSITIVE_RUN_RESERVATIONS_REQUIRED')
    return value


def default_selections(value):
    selections = []
    if isinstance(value, dict):
        if value.get('disabled', False) is not False:
            return selections
        if value.get('id') == 'agent-default-model' and isinstance(value.get('config'), dict):
            selections.append(value['config'])
        for child in value.values():
            selections.extend(default_selections(child))
    elif isinstance(value, list):
        for child in value:
            selections.extend(default_selections(child))
    return selections


class RunAdmission:
    def __init__(self, *, policy, ledger, operation_id, identity_arguments, composed_entries):
        selections = default_selections(composed_entries)
        if len(selections) != 1 or policy['model'] != selections[0].get('model'):
            raise BudgetError('DECLARED_MODEL_NOT_ACTIVE_DEFAULT')
        selected = selections[0]
        if not isinstance(selected.get('provider'), str) or not selected['provider']:
            raise BudgetError('ACTIVE_PROVIDER_REQUIRED')
        effective = {'provider': selected['provider']}
        if selected.get('reasoningEffort') is not None:
            if not isinstance(selected['reasoningEffort'], str):
                raise BudgetError('UNVERIFIED_RUNTIME_SETTING')
            effective['reasoning_effort'] = selected['reasoningEffort']
        if (not isinstance(policy['settings'], dict) or
                any(key not in effective or value != effective[key] for key,value in policy['settings'].items())):
            raise BudgetError('UNVERIFIED_OR_MISMATCHED_RUNTIME_SETTING')
        self.identity = run_identity(**identity_arguments, model=selected['model'], settings=effective)
        self.operation_id = operation_id
        self.dispatched = False
        self.closed = False
        self.budget = Budget(ledger, **policy['limits'])
        try:
            admitted = self.budget.reserve(operation_id, self.identity['fingerprint'], **policy['reservation'])
            if not admitted['admitted']:
                raise BudgetError('OPERATION_ALREADY_RECORDED_NO_REPLAY')
        except BaseException:
            self.budget.close()
            self.closed = True
            raise

    def dispatch(self):
        self.budget.mark_dispatched(self.operation_id)
        self.dispatched = True

    def finish(self):
        if self.closed:
            raise BudgetError('ADMISSION_ALREADY_CLOSED')
        try:
            # CLI output is not a billing authority. Release only on a proven
            # pre-dispatch cancellation; dispatched unknown usage stays reserved.
            return self.budget.settle(self.operation_id, sent=self.dispatched)
        finally:
            self.budget.close()
            self.closed = True
