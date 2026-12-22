from unittest.mock import patch
import requests
from parser_2gis import license as lic


def test_cooldown_tier_mapping():
    assert lic._parse_cooldown_seconds('start') == 6 * 3600
    assert lic._parse_cooldown_seconds('pro') == 3 * 3600
    assert lic._parse_cooldown_seconds('ultra') == 0
    assert lic._parse_cooldown_seconds(None) == 6 * 3600


def test_offline_tiers_and_legacy():
    for plan, elapsed, expected in [('start', 4, False), ('pro', 4, True), ('ultra', 0, True), (None, 4, False)]:
        data = {'key': 'test', 'last_parse_at': 100000 - elapsed * 3600}
        with patch.object(lic, '_site', return_value='https://example.test'), \
             patch.object(lic, '_recover_abandoned_parse'), patch.object(lic, '_flush_parse_finishes'), \
             patch.object(lic, '_load', side_effect=lambda: data.copy()), patch.object(lic, '_save'), \
             patch.object(lic, 'check', return_value={'ok': True, 'offline': True, 'plan': plan}), \
             patch.object(lic.requests, 'post', side_effect=requests.RequestException()), \
             patch.object(lic.time, 'time', return_value=100000):
            assert lic.claim_parse_slot()['ok'] is expected
