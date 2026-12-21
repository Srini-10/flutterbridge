@TestOn('vm')
library;

import 'dart:convert';
import 'dart:io';

import 'package:bridge_analyzer/bridge_analyzer.dart';
import 'package:test/test.dart';

import 'support/temp_project.dart';

Future<List<Map<String, Object?>>> _extract(String source) async {
  final String project = createProject(
    name: 'app',
    libraries: <String, String>{'main.dart': source},
  );
  final Directory out = Directory.systemTemp.createTempSync('local_helper_');
  addTearDown(() => out.deleteSync(recursive: true));

  final AnalyzerResult result = await const BridgeAnalyzer().run(
    AnalyzerRequest(projectRoot: project, outputPath: '${out.path}/uir.ndjson'),
  );
  expect(result.diagnostics.where((Diagnostic d) => d.severity == Severity.error), isEmpty);

  final File document = File('${out.path}/uir.ndjson');
  return document
      .readAsLinesSync()
      .where((String l) => l.isNotEmpty)
      .map((String l) => jsonDecode(l) as Map<String, Object?>)
      .toList();
}

void main() {
  test('inlines local widget helper functions declared inside build()', () async {
    final List<Map<String, Object?>> nodes = await _extract(r'''
import 'package:flutter/material.dart';

class Demo extends StatelessWidget {
  const Demo({super.key});

  @override
  Widget build(BuildContext context) {
    final String prefix = 'Item';

    Widget label(String name) {
      return Text(name);
    }

    Widget prefixed(String name) => Text('$prefix: $name');

    return Column(
      children: [
        label('One'),
        prefixed('Two'),
      ],
    );
  }
}
''');

    final List<Map<String, Object?>> opaque = nodes
        .where((Map<String, Object?> n) =>
            n['kind'] == 'ui.Opaque' || n['kind'] == 'logic.OpaqueStmt' || n['kind'] == 'logic.OpaqueExpr')
        .toList();
    expect(opaque, isEmpty);

    final String encoded = jsonEncode(nodes);
    expect(encoded, contains('One'));
    expect(encoded, contains('Two'));
    expect(encoded, contains('Item'));
  });
}
