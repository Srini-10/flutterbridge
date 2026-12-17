import 'package:flutter/material.dart';

void main() => runApp(const MaterialApp(home: Scaffold(body: RefusalProbe())));

class RefusalProbe extends StatelessWidget {
  const RefusalProbe({super.key});

  @override
  Widget build(BuildContext context) {
    final TextEditingController controller = TextEditingController();
    final FocusNode focusNode = FocusNode();
    return Column(
      children: <Widget>[
        _BadController(controller: controller),
        _BadFocusNode(focusNode: focusNode),
        FocusTraversalGroup(
          policy: WidgetOrderTraversalPolicy(),
          child: const Text('Policy'),
        ),
        Focus(
          onKeyEvent: (FocusNode node, KeyEvent event) => KeyEventResult.ignored,
          child: const Text('Keys'),
        ),
      ],
    );
  }
}

class _BadController extends StatelessWidget {
  const _BadController({required this.controller});
  final TextEditingController controller;

  @override
  Widget build(BuildContext context) {
    return ElevatedButton(
      onPressed: () {
        controller.hasListeners;
      },
      child: const Text('Sel'),
    );
  }
}

class _BadFocusNode extends StatelessWidget {
  const _BadFocusNode({required this.focusNode});
  final FocusNode focusNode;

  @override
  Widget build(BuildContext context) {
    return ElevatedButton(
      onPressed: () {
        focusNode.nextFocus();
      },
      child: const Text('Next'),
    );
  }
}
