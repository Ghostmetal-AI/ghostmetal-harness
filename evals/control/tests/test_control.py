import concurrent.futures
import sys
import tempfile
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from control.budget import Budget, BudgetError
from control.identity import run_identity, acceptance_receipt, reusable


class Controls(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.limits = dict(max_rollouts=2, max_improvers=1, max_tokens=100, max_credit_units=100)

    def tearDown(self):
        self.temp.cleanup()

    def budget(self):
        return Budget(self.root/'budget.sqlite', **self.limits)

    def test_concurrent_reservations_do_not_overcommit(self):
        def reserve(index):
            budget = self.budget()
            try:
                return budget.reserve(str(index), 'a'*64, tokens=60, credit_units=60)['admitted']
            except BudgetError:
                return False
            finally:
                budget.close()
        with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
            admitted = list(pool.map(reserve, range(5)))
        self.assertEqual(sum(admitted), 1)

    def test_unknown_retains_budget_and_cannot_replay_or_cancel(self):
        budget=self.budget()
        try:
            self.assertTrue(budget.reserve('one','a'*64,tokens=100,credit_units=100)['admitted'])
            budget.settle('one')
            self.assertFalse(budget.reserve('one','a'*64,tokens=100,credit_units=100)['admitted'])
            with self.assertRaises(BudgetError):budget.reserve('two','a'*64,tokens=1,credit_units=1)
            with self.assertRaises(BudgetError):budget.settle('one',sent=False)
        finally:budget.close()

    def test_identity_and_limits_cannot_change_under_existing_label(self):
        budget=self.budget()
        try:
            budget.reserve('one','a'*64,tokens=10,credit_units=10)
            with self.assertRaises(BudgetError):budget.reserve('one','b'*64,tokens=10,credit_units=10)
        finally:budget.close()
        with self.assertRaises(BudgetError):Budget(self.root/'budget.sqlite',**{**self.limits,'max_tokens':1000})

    def test_overrun_is_recorded_and_blocks_future_work(self):
        budget=self.budget()
        try:
            budget.reserve('one','a'*64,tokens=10,credit_units=10)
            self.assertEqual(budget.settle('one',tokens=11,credit_units=10)['state'],'overrun')
            self.assertEqual(budget.totals()['tokens'],11)
            with self.assertRaises(BudgetError):budget.reserve('two','a'*64,tokens=1,credit_units=1)
        finally:budget.close()

    def test_known_not_sent_releases_reservation_but_does_not_replay_label(self):
        budget=self.budget()
        try:
            budget.reserve('one','a'*64,tokens=100,credit_units=100)
            budget.settle('one',sent=False)
            self.assertEqual(budget.totals()['tokens'],0)
            self.assertFalse(budget.reserve('one','a'*64,tokens=100,credit_units=100)['admitted'])
            self.assertTrue(budget.reserve('two','a'*64,tokens=100,credit_units=100)['admitted'])
        finally:budget.close()

    def test_partial_usage_survives_follow_up_and_restart(self):
        budget=self.budget()
        budget.reserve('one','a'*64,tokens=100,credit_units=100)
        budget.settle('one',tokens=70)
        budget.close()
        budget=self.budget()
        try:
            self.assertEqual(budget.settle('one')['actual_tokens'],70)
            self.assertEqual(budget.totals()['credit_units'],100)
            with self.assertRaises(BudgetError):budget.settle('one',tokens=0)
            result=budget.settle('one',credit_units=80)
            self.assertEqual((result['state'],result['actual_tokens'],result['actual_credits']),('settled',70,80))
            with self.assertRaises(BudgetError):budget.settle('one',tokens=70,credit_units=80,sent=False)
            self.assertEqual(budget.settle('one'),result)
        finally:budget.close()

    def test_partial_overrun_can_be_completed_but_not_erased(self):
        budget=self.budget()
        try:
            budget.reserve('one','a'*64,tokens=10,credit_units=10)
            self.assertEqual(budget.settle('one',tokens=11)['state'],'overrun')
            self.assertEqual(budget.settle('one',credit_units=7)['state'],'overrun')
            self.assertEqual(budget.totals()['tokens'],11)
            with self.assertRaises(BudgetError):budget.settle('one',tokens=10)
        finally:budget.close()

    def test_cancelled_state_cannot_be_reinterpreted_as_sent(self):
        budget=self.budget()
        try:
            budget.reserve('one','a'*64,tokens=100,credit_units=100)
            original=budget.settle('one',sent=False)
            self.assertEqual(budget.settle('one',sent=False),original)
            with self.assertRaises(BudgetError):budget.settle('one',tokens=0,credit_units=0,sent=True)
        finally:budget.close()

    def test_crash_after_dispatch_cannot_release_or_dispatch_again(self):
        budget=self.budget()
        budget.reserve('one','a'*64,tokens=100,credit_units=100)
        budget.mark_dispatched('one')
        budget.close()
        budget=self.budget()
        try:
            with self.assertRaises(BudgetError):budget.settle('one',sent=False)
            with self.assertRaises(BudgetError):budget.mark_dispatched('one')
            with self.assertRaises(BudgetError):budget.reserve('two','a'*64,tokens=1,credit_units=1)
            self.assertEqual(budget.totals()['tokens'],100)
        finally:budget.close()

    def test_changed_input_model_rubric_and_artifact_reject_reuse(self):
        inputs=self.root/'inputs';inputs.mkdir();(inputs/'file.txt').write_text('one')
        outputs=self.root/'outputs';outputs.mkdir();(outputs/'result.txt').write_text('result')
        args=dict(task_prompt='synthetic task',input_root=inputs,harness_sha256='a'*64,model='test-model',settings={'seed':7},evaluator_sha256='b'*64,rubric_sha256='c'*64)
        original=run_identity(**args);receipt=acceptance_receipt(original,outputs,status='passed',run_id='one')
        self.assertTrue(reusable(receipt,original,outputs))
        self.assertFalse(reusable(receipt,{**original,'model':'another'},outputs))
        self.assertFalse(reusable({k:v for k,v in receipt.items() if k!='run_id'},original,outputs))
        self.assertFalse(reusable(receipt,original,outputs,expected_run_id='other-attempt'))
        self.assertTrue(reusable(receipt,original,outputs,expected_run_id='one'))
        for field,new in [('model','other-model'),('rubric_sha256','d'*64),('settings',{'seed':8}),('task_prompt','changed')]:
            self.assertFalse(reusable(receipt,run_identity(**{**args,field:new}),outputs))
        (inputs/'file.txt').write_text('two')
        self.assertFalse(reusable(receipt,run_identity(**args),outputs))
        (outputs/'result.txt').write_text('modified')
        self.assertFalse(reusable(receipt,original,outputs))
        self.assertFalse(reusable({**receipt,'status':'unknown'},original,outputs))


if __name__=='__main__':unittest.main()
