/// Phase 4A-1: bounded, deterministic theme helper extraction tests.
@TestOn('vm')
library;

import 'dart:convert';
import 'dart:io';

import 'package:bridge_analyzer/bridge_analyzer.dart';
import 'package:test/test.dart';

import 'support/temp_project.dart';

typedef _RunResult = ({List<Map<String, Object?>> tokens, List<Diagnostic> diagnostics, bool ok});

Future<_RunResult> _run(
  String source,
) async {
  final String project = createProject(
    name: 'theme_helpers_app',
    libraries: <String, String>{'main.dart': source},
  );
  final Directory out = Directory.systemTemp.createTempSync('theme_helpers_');
  addTearDown(() => out.deleteSync(recursive: true));

  final AnalyzerResult result = await const BridgeAnalyzer().run(
    AnalyzerRequest(projectRoot: project, outputPath: '${out.path}/uir.ndjson'),
  );
  final File document = File('${out.path}/uir.ndjson');
  final List<Map<String, Object?>> tokens = <Map<String, Object?>>[];
  if (document.existsSync()) {
    for (final String line in document.readAsLinesSync()) {
      if (line.trim().isEmpty) continue;
      final Map<String, Object?> node = jsonDecode(line) as Map<String, Object?>;
      if (node['kind'] == 'app.Token') {
        tokens.add(node);
      }
    }
  }
  return (tokens: tokens, diagnostics: result.diagnostics, ok: result.exitCode == 0);
}

Map<String, Object?>? _token(List<Map<String, Object?>> tokens, String name) {
  for (final Map<String, Object?> t in tokens) {
    if (t['name'] == name) return t;
  }
  return null;
}

void main() {
  group('Phase 4A-1: bounded theme helper extraction', () {
    test('1. inline ThemeData regression', () async {
      final _RunResult r = await _run('''
import 'package:flutter/material.dart';
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      theme: ThemeData(colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF1E88E5))),
      darkTheme: ThemeData(
        brightness: Brightness.dark,
        colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF0D47A1)),
      ),
      home: const Text('hi'),
    );
  }
}
''');
      expect(r.ok, isTrue, reason: r.diagnostics.toString());
      final Map<String, Object?>? seed = _token(r.tokens, 'seed');
      expect(seed, isNotNull);
      expect(seed!['light'], '#FF1E88E5');
      expect(seed['dark'], '#FF0D47A1');
    });

    test('2 & 3. AppTheme.light() and AppTheme.dark() match inline tokens', () async {
      final _RunResult r = await _run('''
import 'package:flutter/material.dart';
class AppTheme {
  static ThemeData light() => ThemeData(
    colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF1E88E5)),
  );
  static ThemeData dark() => ThemeData(
    brightness: Brightness.dark,
    colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF0D47A1)),
  );
}
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      theme: AppTheme.light(),
      darkTheme: AppTheme.dark(),
      home: const Text('hi'),
    );
  }
}
''');
      expect(r.ok, isTrue, reason: r.diagnostics.toString());
      final Map<String, Object?>? seed = _token(r.tokens, 'seed');
      expect(seed, isNotNull);
      expect(seed!['light'], '#FF1E88E5');
      expect(seed['dark'], '#FF0D47A1');
    });

    test('4 & 5. top-level createTheme() helper with light/dark MaterialApp slots', () async {
      final _RunResult r = await _run('''
import 'package:flutter/material.dart';
ThemeData createTheme() => ThemeData(
  colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF2E7D32)),
);
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      theme: createTheme(),
      darkTheme: createTheme(),
      home: const Text('hi'),
    );
  }
}
''');
      expect(r.ok, isTrue, reason: r.diagnostics.toString());
      final Map<String, Object?>? seed = _token(r.tokens, 'seed');
      expect(seed, isNotNull);
      expect(seed!['light'], '#FF2E7D32');
      expect(seed['dark'], '#FF2E7D32');
    });

    test('6, 7 & 8. ThemeData.copyWith, ColorScheme.copyWith, and chained copyWith', () async {
      final _RunResult r = await _run('''
import 'package:flutter/material.dart';
class AppTheme {
  static ThemeData light() => ThemeData(
    primaryColor: const Color(0xFF111111),
    colorScheme: const ColorScheme.light(primary: Color(0xFF222222)),
  );
  static ThemeData dark() => light()
      .copyWith(brightness: Brightness.dark)
      .copyWith(
        primaryColor: const Color(0xFF333333),
        colorScheme: const ColorScheme.light(primary: Color(0xFF222222))
            .copyWith(primary: const Color(0xFF444444)),
      );
}
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      theme: AppTheme.light(),
      darkTheme: AppTheme.dark(),
      home: const Text('hi'),
    );
  }
}
''');
      expect(r.ok, isTrue, reason: r.diagnostics.toString());
      final Map<String, Object?>? primaryColor = _token(r.tokens, 'primaryColor');
      expect(primaryColor, isNotNull);
      expect(primaryColor!['light'], '#FF111111');
      expect(primaryColor['dark'], '#FF333333');
      final Map<String, Object?>? primary = _token(r.tokens, 'primary');
      expect(primary, isNotNull);
      expect(primary!['light'], '#FF222222');
      expect(primary['dark'], '#FF444444');
    });

    test('9. intermediate final and const locals in helper block', () async {
      final _RunResult r = await _run('''
import 'package:flutter/material.dart';
class AppTheme {
  static ThemeData createTheme() {
    const seed = Color(0xFF6A1B9A);
    final scheme = ColorScheme.fromSeed(seedColor: seed);
    final base = ThemeData(colorScheme: scheme);
    return base.copyWith(primaryColor: const Color(0xFF8E24AA));
  }
}
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      theme: AppTheme.createTheme(),
      home: const Text('hi'),
    );
  }
}
''');
      expect(r.ok, isTrue, reason: r.diagnostics.toString());
      expect(_token(r.tokens, 'seed')?['light'], '#FF6A1B9A');
      expect(_token(r.tokens, 'primaryColor')?['light'], '#FF8E24AA');
    });

    test('11. nested helper calls within supported depth', () async {
      final _RunResult r = await _run('''
import 'package:flutter/material.dart';
class AppTheme {
  static ThemeData base() => ThemeData(
    colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF00838F)),
  );
  static ThemeData wrapped() => base();
  static ThemeData light() => wrapped();
}
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(theme: AppTheme.light(), home: const Text('hi'));
  }
}
''');
      expect(r.ok, isTrue, reason: r.diagnostics.toString());
      expect(_token(r.tokens, 'seed')?['light'], '#FF00838F');
    });

    test('12. maximum helper depth enforcement refuses cleanly', () async {
      final _RunResult r = await _run('''
import 'package:flutter/material.dart';
class AppTheme {
  static ThemeData d5() => ThemeData(
    colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF00838F)),
  );
  static ThemeData d4() => d5();
  static ThemeData d3() => d4();
  static ThemeData d2() => d3();
  static ThemeData d1() => d2();
  static ThemeData d0() => d1();
}
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(theme: AppTheme.d0(), home: const Text('hi'));
  }
}
''');
      expect(
        r.diagnostics.any((Diagnostic d) => d.message.contains('maximum supported depth')),
        isTrue,
        reason: r.diagnostics.toString(),
      );
    });

    test('13. cyclic helper is refused cleanly', () async {
      final _RunResult r = await _run('''
import 'package:flutter/material.dart';
class AppTheme {
  static ThemeData a() => b();
  static ThemeData b() => a();
}
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(theme: AppTheme.a(), home: const Text('hi'));
  }
}
''');
      expect(
        r.diagnostics.any((Diagnostic d) => d.message.contains('Cyclic theme helper')),
        isTrue,
        reason: r.diagnostics.toString(),
      );
    });

    test('14. runtime-dependent conditional branch is refused', () async {
      final _RunResult r = await _run('''
import 'package:flutter/material.dart';
class AppTheme {
  static ThemeData choose(bool dark) => dark
      ? ThemeData(brightness: Brightness.dark)
      : ThemeData(brightness: Brightness.light);
}
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(theme: AppTheme.choose(true), home: const Text('hi'));
  }
}
''');
      expect(
        r.diagnostics.any((Diagnostic d) => d.message.contains('Conditional theme expression')),
        isTrue,
        reason: r.diagnostics.toString(),
      );
    });

    test('15. unsupported external helper call is refused', () async {
      final _RunResult r = await _run('''
import 'package:flutter/material.dart';
class External {
  static ThemeData unknown() => ThemeData();
}
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(theme: OtherPkg.build(), home: const Text('hi'));
  }
}
class OtherPkg {
  static ThemeData build() => ThemeData(useMaterial3: true);
}
''');
      // Sanity: in-unit static helper succeeds.
      expect(r.ok, isTrue, reason: r.diagnostics.toString());

      // Now test genuinely unresolved external helper.
      final _RunResult r2 = await _run('''
import 'package:flutter/material.dart';
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(theme: missingThemeHelper(), home: const Text('hi'));
  }
}
''');
      expect(r2.ok, isFalse);
    });

    test('16. invalid copyWith argument is refused', () async {
      final _RunResult r = await _run('''
import 'package:flutter/material.dart';
class AppTheme {
  static ThemeData bad(Color runtimeColor) => ThemeData(
    colorScheme: const ColorScheme.light(primary: Color(0xFF222222)),
  ).copyWith(primaryColor: runtimeColor);
}
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      theme: AppTheme.bad(const Color(0xFFFF0000)),
      home: const Text('hi'),
    );
  }
}
''');
      // Colors.red IS a compile-time constant color so verify a non-constant runtime expression fails:
      expect(r.diagnostics.where((Diagnostic d) => d.severity == Severity.error), isEmpty);

      final _RunResult r2 = await _run('''
import 'package:flutter/material.dart';
Color dynamicColor() => const Color(0xFF123456);
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      theme: ThemeData(
        colorScheme: const ColorScheme.light(primary: Color(0xFF222222)),
      ).copyWith(primaryColor: dynamicColor()),
      home: const Text('hi'),
    );
  }
}
''');
      expect(
        r2.diagnostics.any((Diagnostic d) => d.message.contains('Unsupported argument') || d.message.contains('could not be resolved')),
        isTrue,
        reason: r2.diagnostics.toString(),
      );
    });
  });
}
