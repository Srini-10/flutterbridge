/// Phase 4A-2: static, deterministic `ThemeExtension<T>` extraction tests.
@TestOn('vm')
library;

import 'dart:convert';
import 'dart:io';

import 'package:bridge_analyzer/bridge_analyzer.dart';
import 'package:test/test.dart';

import 'support/temp_project.dart';

typedef _RunResult = ({List<Map<String, Object?>> tokens, List<Diagnostic> diagnostics, String raw});

Future<_RunResult> _run(String source) async {
  final String project = createProject(
    name: 'theme_ext_app',
    libraries: <String, String>{'main.dart': source},
  );
  final Directory out = Directory.systemTemp.createTempSync('theme_ext_');
  addTearDown(() => out.deleteSync(recursive: true));

  final AnalyzerResult result = await const BridgeAnalyzer().run(
    AnalyzerRequest(projectRoot: project, outputPath: '${out.path}/uir.ndjson'),
  );
  final File document = File('${out.path}/uir.ndjson');
  final String raw = document.existsSync() ? document.readAsStringSync() : '';
  final List<Map<String, Object?>> tokens = <Map<String, Object?>>[];
  if (raw.isNotEmpty) {
    for (final String line in raw.split('\n')) {
      if (line.trim().isEmpty) continue;
      final Map<String, Object?> node = jsonDecode(line) as Map<String, Object?>;
      if (node['kind'] == 'app.Token') {
        tokens.add(node);
      }
    }
  }
  return (tokens: tokens, diagnostics: result.diagnostics, raw: raw);
}

Map<String, Object?>? _token(List<Map<String, Object?>> tokens, String name) {
  for (final Map<String, Object?> t in tokens) {
    if (t['name'] == name) return t;
  }
  return null;
}

const String _brandColorsDef = '''
class BrandColors extends ThemeExtension<BrandColors> {
  const BrandColors({required this.accent, required this.muted});
  final Color accent;
  final Color muted;
  @override
  BrandColors copyWith({Color? accent, Color? muted}) =>
      BrandColors(accent: accent ?? this.accent, muted: muted ?? this.muted);
  @override
  BrandColors lerp(covariant ThemeExtension<BrandColors>? other, double t) => this;
}
''';

void main() {
  group('Phase 4A-2: ThemeExtension extraction', () {
    test('1. single extension with Color fields', () async {
      final _RunResult r = await _run('''
import 'package:flutter/material.dart';
$_brandColorsDef
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      theme: ThemeData(
        extensions: const <ThemeExtension<dynamic>>[
          BrandColors(accent: Color(0xFF1E88E5), muted: Color(0xFF90A4AE)),
        ],
      ),
      home: const Text('hi'),
    );
  }
}
''');
      final Map<String, Object?>? accent = _token(r.tokens, 'ext.BrandColors.accent');
      final Map<String, Object?>? muted = _token(r.tokens, 'ext.BrandColors.muted');
      expect(accent, isNotNull, reason: r.diagnostics.toString());
      expect(accent!['group'], 'color');
      expect(accent['light'], '#FF1E88E5');
      expect(muted!['light'], '#FF90A4AE');
    });

    test('2 & 3. multiple extension classes with double, int, and String fields', () async {
      final _RunResult r = await _run('''
import 'package:flutter/material.dart';
$_brandColorsDef
class SpacingTokens extends ThemeExtension<SpacingTokens> {
  const SpacingTokens({required this.gap, required this.columns, required this.label});
  final double gap;
  final int columns;
  final String label;
  @override
  SpacingTokens copyWith() => this;
  @override
  SpacingTokens lerp(covariant ThemeExtension<SpacingTokens>? other, double t) => this;
}
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      theme: ThemeData(
        extensions: const <ThemeExtension<dynamic>>[
          BrandColors(accent: Color(0xFF1E88E5), muted: Color(0xFF607D8B)),
          SpacingTokens(gap: 12.5, columns: 4, label: 'compact'),
        ],
      ),
      home: const Text('hi'),
    );
  }
}
''');
      expect(_token(r.tokens, 'ext.BrandColors.accent')?['light'], '#FF1E88E5');
      final Map<String, Object?>? gap = _token(r.tokens, 'ext.SpacingTokens.gap');
      final Map<String, Object?>? cols = _token(r.tokens, 'ext.SpacingTokens.columns');
      final Map<String, Object?>? label = _token(r.tokens, 'ext.SpacingTokens.label');
      expect(gap?['group'], 'space');
      expect(gap?['light'], 12.5);
      expect(cols?['group'], 'space');
      expect(cols?['light'], 4);
      expect(label?['group'], 'typography');
      expect(label?['light'], 'compact');
    });

    test('4 & 5. light/dark extension pairs match via Phase 4A-1 theme helpers', () async {
      final _RunResult r = await _run('''
import 'package:flutter/material.dart';
$_brandColorsDef
class AppTheme {
  static ThemeData light() => ThemeData(
    extensions: const <ThemeExtension<dynamic>>[
      BrandColors(accent: Color(0xFF1E88E5), muted: Color(0xFF607D8B)),
    ],
  );
  static ThemeData dark() => ThemeData(
    brightness: Brightness.dark,
    extensions: const <ThemeExtension<dynamic>>[
      BrandColors(accent: Color(0xFF90CAF9), muted: Color(0xFFB0BEC5)),
    ],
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
      final Map<String, Object?>? accent = _token(r.tokens, 'ext.BrandColors.accent');
      expect(accent?['light'], '#FF1E88E5');
      expect(accent?['dark'], '#FF90CAF9');
      final Map<String, Object?>? muted = _token(r.tokens, 'ext.BrandColors.muted');
      expect(muted?['light'], '#FF607D8B');
      expect(muted?['dark'], '#FFB0BEC5');
    });

    test('6. ThemeData.copyWith replaces extensions list', () async {
      final _RunResult r = await _run('''
import 'package:flutter/material.dart';
$_brandColorsDef
class AppTheme {
  static ThemeData light() => ThemeData(
    extensions: const <ThemeExtension<dynamic>>[
      BrandColors(accent: Color(0xFF111111), muted: Color(0xFF222222)),
    ],
  );
  static ThemeData dark() => light().copyWith(
    brightness: Brightness.dark,
    extensions: const <ThemeExtension<dynamic>>[
      BrandColors(accent: Color(0xFFAAAAAA), muted: Color(0xFFBBBBBB)),
    ],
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
      final Map<String, Object?>? accent = _token(r.tokens, 'ext.BrandColors.accent');
      expect(accent?['light'], '#FF111111');
      expect(accent?['dark'], '#FFAAAAAA');
    });

    test('7. duplicate extension registration is refused cleanly', () async {
      final _RunResult r = await _run('''
import 'package:flutter/material.dart';
$_brandColorsDef
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      theme: ThemeData(
        extensions: const <ThemeExtension<dynamic>>[
          BrandColors(accent: Color(0xFF111111), muted: Color(0xFF222222)),
          BrandColors(accent: Color(0xFF333333), muted: Color(0xFF444444)),
        ],
      ),
      home: const Text('hi'),
    );
  }
}
''');
      expect(
        r.diagnostics.any((Diagnostic d) => d.message.contains('Duplicate `ThemeExtension`')),
        isTrue,
        reason: r.diagnostics.toString(),
      );
      expect(_token(r.tokens, 'ext.BrandColors.accent'), isNull);
    });

    test('8. missing extension registration on lookup is refused', () async {
      final _RunResult r = await _run('''
import 'package:flutter/material.dart';
$_brandColorsDef
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    final c = Theme.of(context).extension<BrandColors>()!.accent;
    return MaterialApp(home: Text('\$c'));
  }
}
''');
      expect(
        r.diagnostics.any((Diagnostic d) => d.message.contains('unregistered')),
        isTrue,
        reason: r.diagnostics.toString(),
      );
    });

    test('9 & 10. nullable and non-null lookups succeed without unregistered warning when registered', () async {
      final _RunResult r = await _run('''
import 'package:flutter/material.dart';
$_brandColorsDef
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    final c1 = Theme.of(context).extension<BrandColors>()!.accent;
    final c2 = Theme.of(context).extension<BrandColors>()?.muted;
    return MaterialApp(
      theme: ThemeData(
        extensions: const <ThemeExtension<dynamic>>[
          BrandColors(accent: Color(0xFF1E88E5), muted: Color(0xFF607D8B)),
        ],
      ),
      home: Text('\$c1 \$c2'),
    );
  }
}
''');
      expect(
        r.diagnostics.any((Diagnostic d) => d.message.contains('unregistered')),
        isFalse,
        reason: r.diagnostics.toString(),
      );
    });

    test('11. unsupported field types are refused', () async {
      final _RunResult r = await _run('''
import 'package:flutter/material.dart';
class BadExt extends ThemeExtension<BadExt> {
  const BadExt({required this.flags});
  final bool flags;
  @override
  BadExt copyWith() => this;
  @override
  BadExt lerp(covariant ThemeExtension<BadExt>? other, double t) => this;
}
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      theme: ThemeData(
        extensions: const <ThemeExtension<dynamic>>[
          BadExt(flags: true),
        ],
      ),
      home: const Text('hi'),
    );
  }
}
''');
      expect(
        r.diagnostics.any((Diagnostic d) => d.message.contains('Unsupported or non-constant field')),
        isTrue,
        reason: r.diagnostics.toString(),
      );
      expect(_token(r.tokens, 'ext.BadExt.flags'), isNull);
    });

    test('12. runtime-dependent field value is refused', () async {
      final _RunResult r = await _run('''
import 'package:flutter/material.dart';
$_brandColorsDef
Color dynamicColor() => const Color(0xFF123456);
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      theme: ThemeData(
        extensions: <ThemeExtension<dynamic>>[
          BrandColors(accent: dynamicColor(), muted: const Color(0xFF222222)),
        ],
      ),
      home: const Text('hi'),
    );
  }
}
''');
      expect(
        r.diagnostics.any((Diagnostic d) => d.message.contains('Unsupported or non-constant field')),
        isTrue,
        reason: r.diagnostics.toString(),
      );
    });

    test('13. unsupported lerp invocation is refused', () async {
      final _RunResult r = await _run('''
import 'package:flutter/material.dart';
$_brandColorsDef
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    const a = BrandColors(accent: Color(0xFF111111), muted: Color(0xFF222222));
    final b = a.lerp(a, 0.5);
    return MaterialApp(
      theme: ThemeData(extensions: <ThemeExtension<dynamic>>[a]),
      home: Text('\$b'),
    );
  }
}
''');
      expect(
        r.diagnostics.any((Diagnostic d) => d.message.contains('lerp')),
        isTrue,
        reason: r.diagnostics.toString(),
      );
    });

    test('14. repeated extraction is byte-identical', () async {
      const String source = '''
import 'package:flutter/material.dart';
$_brandColorsDef
class MyApp extends StatelessWidget {
  const MyApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      theme: ThemeData(
        extensions: const <ThemeExtension<dynamic>>[
          BrandColors(accent: Color(0xFF1E88E5), muted: Color(0xFF607D8B)),
        ],
      ),
      home: const Text('hi'),
    );
  }
}
''';
      final _RunResult a = await _run(source);
      final _RunResult b = await _run(source);
      expect(a.tokens, equals(b.tokens));
    });
  });
}
