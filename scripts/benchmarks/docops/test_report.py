import unittest
import json
import tempfile
from pathlib import Path
from report import aggregate, verify_negative_calibration, trial_rows
from prepare import task_preflight


class ReportTests(unittest.TestCase):
    def setUp(self):
        self.plan = {"tasks": [{"key": "a", "level": "L4"}, {"key": "b", "level": "L4"}],
                     "arms": ["no-skill"], "repeats": 1}
        self.row = {"task": "a", "arm": "no-skill", "nativeReward": 1,
                    "estimatedCostUSD": None, "status": "finished", "testCount": 2}

    def test_missing_trials_do_not_become_a_perfect_score(self):
        summary = aggregate(self.plan, [self.row])[0]
        self.assertEqual(summary["expected"], 2)
        self.assertEqual(summary["notRunOrMissing"], 1)
        self.assertIsNone(summary["nativeScore"])
        self.assertEqual(summary["unknownCostTrials"], 1)

    def test_failed_tasks_stay_in_denominator(self):
        summary = aggregate(self.plan, [self.row, {**self.row, "task": "b", "nativeReward": 0}])[0]
        self.assertEqual(summary["nativeScore"], 0.5)

    def test_duplicate_attempts_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "duplicate"):
            aggregate(self.plan, [self.row, self.row])

    def test_transport_failure_is_not_a_capability_score(self):
        summary = aggregate(self.plan, [self.row, {**self.row, "task": "b", "nativeReward": 0, "status": "transport_error"}])[0]
        self.assertIsNone(summary["nativeScore"])
        self.assertEqual(summary["infrastructureOrTransportErrors"], 1)

    def test_negative_calibration_requires_all_tasks_and_actual_checks(self):
        negative = {**self.row, "nativeReward": 0}
        with self.assertRaisesRegex(ValueError, "incomplete"):
            verify_negative_calibration(self.plan, [negative])
        with self.assertRaisesRegex(ValueError, "failed"):
            verify_negative_calibration(self.plan, [negative, {**negative, "task": "b", "testCount": 0}])
        verify_negative_calibration(self.plan, [negative, {**negative, "task": "b"}])

    def test_upstream_display_name_is_not_the_task_directory_key(self):
        with tempfile.TemporaryDirectory() as root:
            trial = Path(root, "trial-1")
            trial.mkdir()
            (trial / "result.json").write_text(json.dumps({
                "task_name": "documentbenchmark/final130__a", "trial_name": "trial-1",
                "config": {"task": {"path": "/source/tasks/a"}, "agent": {}},
                "agent_result": {"metadata": {"transportError": ""}},
                "verifier_result": {"rewards": {"reward": 0}}
            }))
            row = trial_rows(Path(root))[0]
            self.assertEqual(row["task"], "a")
            self.assertEqual(row["nativeTaskName"], "documentbenchmark/final130__a")
            self.assertEqual(row["status"], "transport_error")
            self.assertEqual(row["error"], "model_transport_interrupted")
            (trial / "agent").mkdir()
            (trial / "agent/adapter-errors.log").write_text("Traceback ...\nTimeoutError\n")
            self.assertEqual(trial_rows(Path(root))[0]["status"], "model_timeout")
            (trial / "agent/adapter-errors.log").write_text(
                "Traceback ...\nTimeoutError\n\nTraceback ...\nFileNotFoundError: missing CLI\n")
            self.assertEqual(trial_rows(Path(root))[0]["status"], "transport_error")

    def test_preflight_rejects_missing_inputs_and_exposed_answers(self):
        with tempfile.TemporaryDirectory() as root:
            task = Path(root)
            env = task / "environment"
            env.mkdir()
            (env / "Dockerfile").write_text("FROM image\nCOPY skills/ /skills/\n")
            self.assertTrue(task_preflight(task).startswith("missing_"))
            (env / "skills").mkdir()
            self.assertIsNone(task_preflight(task))
            (env / "Dockerfile").write_text("FROM image\nCOPY task_metadata.json /root/task_metadata.json\n")
            (env / "task_metadata.json").write_text('{"verifier_expectations": {"answer": 1}}')
            self.assertEqual(task_preflight(task), "verifier_expectations_copied_into_agent_environment")


if __name__ == "__main__":
    unittest.main()
