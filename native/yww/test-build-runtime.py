import importlib.util
from pathlib import Path
import tempfile
import unittest


SCRIPT = Path(__file__).with_name("build-runtime.py")
SPEC = importlib.util.spec_from_file_location("yww_build_runtime", SCRIPT)
BUILD_RUNTIME = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(BUILD_RUNTIME)


class CheckedReplaceTests(unittest.TestCase):
    def test_existing_replacement_elsewhere_does_not_skip_target(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "source.cpp"
            path.write_text(
                "already patched: new call\n"
                "target call: old call\n"
            )

            BUILD_RUNTIME.checked_replace(path, "old call", "new call")

            self.assertEqual(
                path.read_text(),
                "already patched: new call\n"
                "target call: new call\n",
            )

    def test_replacement_that_keeps_original_text_is_idempotent(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "source.cpp"
            path.write_text("// declaration\n")

            BUILD_RUNTIME.checked_replace(
                path, "// declaration", "#include <example>\n\n// declaration"
            )
            BUILD_RUNTIME.checked_replace(
                path, "// declaration", "#include <example>\n\n// declaration"
            )

            self.assertEqual(
                path.read_text(), "#include <example>\n\n// declaration\n"
            )

    def test_v32_null_shader_resource_uses_existing_not_found_path(self):
        with tempfile.TemporaryDirectory() as directory:
            cpp_root = Path(directory)
            shard = cpp_root / "src" / "shard_5527.cpp"
            shard.parent.mkdir()
            shard.write_text(
                "    cpu.gpr[5] = memory.read32(cpu.gpr[30] + "
                "static_cast<uint32_t>(24), cpu.pc);\n"
                "    cpu.pc += 4;\n"
                "    // 0x02C162B8: 0x800500D0\n"
            )

            BUILD_RUNTIME.patch_yww_update_null_shader_resource_lookup(cpp_root)
            patched = shard.read_text()
            self.assertIn("YWW_V32_NULL_SHADER_RESOURCE_LOOKUP", patched)
            self.assertIn("cpu.pc = 0x02C16328;", patched)
            self.assertLess(
                patched.index("if (cpu.gpr[5] == 0)"),
                patched.index("// 0x02C162B8"),
            )

            BUILD_RUNTIME.patch_yww_update_null_shader_resource_lookup(cpp_root)
            self.assertEqual(shard.read_text(), patched)


if __name__ == "__main__":
    unittest.main()
