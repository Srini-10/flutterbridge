@TestOn('vm')
library;

import 'dart:convert';
import 'dart:io';

import 'package:bridge_analyzer/bridge_analyzer.dart';
import 'package:test/test.dart';

import 'support/temp_project.dart';

Future<List<Map<String, Object?>>> _extract(String source) async {
  final Map<String, String> snackbarFlutter = <String, String>{
    ...flutterPackage,
    'widgets.dart':
        '${flutterPackage['widgets.dart']!}\n'
        '''
class SnackBar extends Widget {
  const SnackBar({required this.content});
  final Widget content;
}

class ScaffoldMessengerState {
  void showSnackBar(SnackBar snackBar) {}
}

class ScaffoldMessenger extends Widget {
  const ScaffoldMessenger({required this.child});
  final Widget child;
  static ScaffoldMessengerState of(BuildContext context) => ScaffoldMessengerState();
}
''',
  };
  final String project = createProject(
    name: 'app',
    libraries: <String, String>{'main.dart': source},
    dependencies: <String, Map<String, String>>{'flutter': snackbarFlutter},
  );
  final Directory out = Directory.systemTemp.createTempSync('snackbar_var_');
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
  test('extracts presentedContent on final SnackBar local variables', () async {
    final List<Map<String, Object?>> nodes = await _extract('''
import 'package:flutter/material.dart';

class Demo extends StatelessWidget {
  const Demo({super.key});

  @override
  Widget build(BuildContext context) {
    return ElevatedButton(
      onPressed: () {
        final snackBar = SnackBar(content: Text('Saved'));
        ScaffoldMessenger.of(context).showSnackBar(snackBar);
      },
      child: Text('Save'),
    );
  }
}
''');

    final String encoded = jsonEncode(nodes);
    expect(encoded, contains('"presentedContent"'));
    expect(encoded, contains('Saved'));
  });
}
