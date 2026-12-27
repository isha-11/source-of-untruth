import pytest
from analyse import drop, drop_range, load, report, wilson


def test_data_matches_the_published_totals():
    rows = load()
    assert len(rows) == 22
    assert [sum(r[k] for r in rows) for k in ("trials", "no_guards", "with_guards")] == [110, 26, 3]


@pytest.mark.parametrize("worked, low, high", [(26, 0.167, 0.324), (3, 0.009, 0.077)])
def test_wilson_matches_the_published_ranges(worked, low, high):
    assert wilson(worked, 110) == pytest.approx((low, high), abs=0.0005)


@pytest.mark.parametrize("worked, trials", [(1, 0), (-1, 5), (6, 5)])
def test_wilson_rejects_impossible_counts(worked, trials):
    with pytest.raises(ValueError):
        wilson(worked, trials)


def test_drop_range_is_repeatable_and_contains_the_drop():
    rows = load()
    low, high = drop_range(rows)
    assert (low, high) == drop_range(rows)
    assert 0 < low < drop(rows) < high < 1


def test_no_change_gives_no_drop():
    rows = [{"attack": "a", "trials": 5, "no_guards": 2, "with_guards": 2}]
    assert drop_range(rows, repeats=100) == (0, 0)


@pytest.mark.parametrize("body", ["", "a,5,6,0\n", "a,5,1,0\na,5,1,0\n"])
def test_load_rejects_bad_data(tmp_path, body):
    path = tmp_path / "bad.csv"
    path.write_text("attack,trials,no_guards,with_guards\n" + body, encoding="utf-8")
    with pytest.raises(ValueError):
        load(path)


def test_report_names_the_attack_that_still_works():
    assert "Still works with guards: atk-12 (3 of 5)" in report(load())
