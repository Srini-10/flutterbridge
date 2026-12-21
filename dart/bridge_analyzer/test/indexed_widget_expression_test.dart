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
  final Directory out = Directory.systemTemp.createTempSync('indexed_widget_');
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
  test('extracts indexed widget expressions (list[index]) as ui.Nodes', () async {
    final List<Map<String, Object?>> nodes = await _extract('''
import 'package:flutter/material.dart';

class Demo extends StatelessWidget {
  const Demo({super.key, required this.items});

  final List<Widget> items;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [items[0]],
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
    expect(encoded, contains('"kind":"ui.Nodes"'));
    expect(encoded, contains('"method":"[]"'));
  });
}
