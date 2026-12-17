import 'package:flutter/material.dart';

void main() => runApp(
  MaterialApp(
    theme: ThemeData(colorSchemeSeed: const Color(0xFF6750A4)),
    home: const Scaffold(body: FocusControlsDemo()),
  ),
);

class FocusControlsDemo extends StatefulWidget {
  const FocusControlsDemo({super.key});

  @override
  State<FocusControlsDemo> createState() => _FocusControlsDemoState();
}

class _FocusControlsDemoState extends State<FocusControlsDemo> {
  final TextEditingController _controller = TextEditingController(text: 'seed');
  final FocusNode _focusNode = FocusNode();
  bool _focused = false;
  bool _hovered = false;
  String _fieldText = 'seed';

  @override
  void dispose() {
    _controller.dispose();
    _focusNode.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return FocusTraversalGroup(
      child: Column(
        children: <Widget>[
          Text('> text=${_controller.text} typed=$_fieldText focused=$_focused hovered=$_hovered'),
          TextField(
            controller: _controller,
            onChanged: (String value) {
              setState(() {
                _fieldText = value;
              });
            },
          ),
          _ClearButton(
            controller: _controller,
            onCleared: () {
              setState(() {
                _fieldText = '';
              });
            },
          ),
          _FocusCard(
            focusNode: _focusNode,
            onFocusChange: (bool next) {
              setState(() {
                _focused = next;
              });
            },
          ),
          ElevatedButton(
            onPressed: () {
              _focusNode.unfocus();
            },
            child: const Text('Unfocus'),
          ),
          MouseRegion(
            onEnter: (_) {
              setState(() {
                _hovered = true;
              });
            },
            onExit: (_) {
              setState(() {
                _hovered = false;
              });
            },
            child: const Text('HoverTarget'),
          ),
          ElevatedButton(
            onPressed: () {
              showDialog<void>(
                context: context,
                builder: (BuildContext dialogContext) => Dialog.fullscreen(
                  child: Column(
                    children: <Widget>[
                      const Text('Fullscreen body'),
                      TextButton(
                        onPressed: () => Navigator.of(dialogContext).pop(),
                        child: const Text('Close Full'),
                      ),
                    ],
                  ),
                ),
              );
            },
            child: const Text('Open Full'),
          ),
          ElevatedButton(
            onPressed: () {
              showDialog<void>(
                context: context,
                builder: (BuildContext dialogContext) => Dialog(
                  child: TextButton(
                    onPressed: () => Navigator.of(dialogContext).pop(),
                    child: const Text('Close Modal'),
                  ),
                ),
              );
            },
            child: const Text('Open Modal'),
          ),
        ],
      ),
    );
  }
}

class _ClearButton extends StatelessWidget {
  const _ClearButton({required this.controller, required this.onCleared});

  final TextEditingController controller;
  final VoidCallback onCleared;

  @override
  Widget build(BuildContext context) {
    return IconButton(
      icon: const Text('Clear'),
      onPressed: () {
        controller.clear();
        onCleared();
      },
    );
  }
}

class _FocusCard extends StatelessWidget {
  const _FocusCard({required this.focusNode, required this.onFocusChange});

  final FocusNode focusNode;
  final ValueChanged<bool> onFocusChange;

  @override
  Widget build(BuildContext context) {
    return Focus(
      focusNode: focusNode,
      canRequestFocus: true,
      onFocusChange: onFocusChange,
      child: ElevatedButton(
        onPressed: () {
          focusNode.requestFocus();
        },
        child: const Text('Focus Card'),
      ),
    );
  }
}
