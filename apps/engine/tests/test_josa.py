from agentloom.graph.josa import josa


def test_particles_follow_how_a_name_ends():
    assert josa("학생", "로/으로") == "학생으로" and josa("검토", "로/으로") == "검토로"
    assert josa("모델", "로/으로") == "모델로" and josa("모델", "을/를") == "모델을"
    assert josa("Claude", "은/는") == "Claude는" and josa("r05", "로/으로") == "r05로"
    assert josa("답", "이/가") == "답이" and josa("점수", "와/과") == "점수와"
