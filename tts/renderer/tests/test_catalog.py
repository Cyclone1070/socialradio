from __future__ import annotations

import hashlib
import json
import unittest

from tts.renderer import build_voice_catalog as builder


class CatalogueAssetTests(unittest.TestCase):
    def test_checked_in_catalogue_equals_a_fresh_manifest_build(self) -> None:
        rebuilt = builder.build_catalog(builder.DEFAULT_MANIFEST)
        stored = json.loads(builder.DEFAULT_CATALOG.read_text(encoding="utf-8"))
        self.assertEqual(rebuilt, stored)

    def test_the_catalogue_has_three_fixed_hosts_and_24_crossed_callers(self) -> None:
        catalog = json.loads(builder.DEFAULT_CATALOG.read_text(encoding="utf-8"))
        self.assertEqual(
            catalog["assignments"],
            {
                "Nina": {"kind": "fixed", "voiceId": "nina"},
                "Sam": {"kind": "fixed", "voiceId": "sam"},
                "Bob": {"kind": "fixed", "voiceId": "bob"},
                "Caller": {"kind": "rotating", "pool": catalog["assignments"]["Caller"]["pool"]},
            },
        )
        pool = catalog["assignments"]["Caller"]["pool"]
        self.assertEqual(len(pool), 24)
        self.assertEqual(len(set(pool)), 24)
        recipes = {voice["id"]: voice["recipe"] for voice in catalog["voices"]}
        self.assertEqual(set(recipes), {"nina", "sam", "bob", *pool})
        for voice_id in pool:
            recipe = recipes[voice_id]
            self.assertEqual(recipe["kind"], "derived")
            self.assertNotEqual(recipe["performer"], recipe["target"])
            self.assertEqual(recipe["tau"], 0.3)
            self.assertNotIn("defaultDelivery", recipe)

    def test_version_is_the_canonical_body_hash(self) -> None:
        catalog = json.loads(builder.DEFAULT_CATALOG.read_text(encoding="utf-8"))
        body = {"assignments": catalog["assignments"], "voices": catalog["voices"]}
        expected = "sha256:" + hashlib.sha256(
            builder.canonical_json(body).encode()
        ).hexdigest()
        self.assertEqual(catalog["version"], expected)


if __name__ == "__main__":
    unittest.main()
