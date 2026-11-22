import json
import sys
import tempfile
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[2]))
from control.admission import RunAdmission, read_policy
from control.budget import Budget, BudgetError


class AdmissionTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.root=Path(self.tmp.name)
        self.inputs=self.root/'inputs';self.inputs.mkdir()
        self.policy={'schema':1,'model':'synthetic-model','settings':{},
          'limits':dict(max_rollouts=1,max_improvers=0,max_tokens=100,max_credit_units=100),
          'reservation':dict(tokens=100,credit_units=100)}
        self.arguments=dict(task_prompt='synthetic',input_root=self.inputs,harness_sha256='a'*64,
                            evaluator_sha256='b'*64,rubric_sha256='c'*64)

    def tearDown(self):self.tmp.cleanup()

    def admit(self,**kwargs):
        return RunAdmission(policy=self.policy,ledger=self.root/'budget.sqlite',operation_id='phase/task',
          identity_arguments=self.arguments,composed_entries=kwargs.get('entries',[{'id':'agent-default-model','config':{'model':'synthetic-model','provider':'synthetic'}}]))

    def test_launch_cancelled_before_dispatch_releases_reserve(self):
        admission=self.admit()
        self.assertEqual(admission.finish()['state'],'cancelled_before_send')
        budget=Budget(self.root/'budget.sqlite',**self.policy['limits'])
        try:self.assertEqual(budget.totals()['tokens'],0)
        finally:budget.close()
        with self.assertRaises(BudgetError):self.admit()

    def test_dispatched_cli_with_no_trusted_usage_keeps_reserve(self):
        admission=self.admit();admission.dispatch()
        result=admission.finish()
        self.assertEqual(result['state'],'unknown')
        self.assertEqual(result['tokens'],100)
        with self.assertRaises(BudgetError):self.admit()

    def test_model_label_must_exist_in_actual_composed_config(self):
        with self.assertRaisesRegex(BudgetError,'MODEL_NOT_ACTIVE_DEFAULT'):
            self.admit(entries=[{'id':'agent-default-model','config':{'model':'different-model','provider':'synthetic'}},
                                {'id':'unused-helper','disabled':True,'config':{'model':'synthetic-model'}}])
        self.assertFalse((self.root/'budget.sqlite').exists())

    def test_declared_parameters_must_match_active_native_selection(self):
        self.policy['settings']={'temperature':0}
        with self.assertRaisesRegex(BudgetError,'RUNTIME_SETTING'):self.admit()
        self.policy['settings']={'provider':'different'}
        with self.assertRaisesRegex(BudgetError,'RUNTIME_SETTING'):self.admit()
        self.policy['settings']={}
        admission=self.admit()
        self.assertEqual(admission.identity['settings'],{'provider':'synthetic'})
        admission.finish()

    def test_missing_or_zero_reservation_is_refused(self):
        file=self.root/'policy.json'
        file.write_text(json.dumps(self.policy))
        self.assertEqual(read_policy(file),self.policy)
        self.policy['reservation']['tokens']=0
        file.write_text(json.dumps(self.policy))
        with self.assertRaises(BudgetError):read_policy(file)


if __name__=='__main__':unittest.main()
