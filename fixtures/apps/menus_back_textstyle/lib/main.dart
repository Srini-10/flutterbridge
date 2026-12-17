import 'package:flutter/material.dart';

void main() => runApp(
  MaterialApp(
    theme: ThemeData(colorSchemeSeed: const Color(0xFF6750A4)),
    home: const Scaffold(body: MenusBackDemo()),
  ),
);

enum ColorChoice {
  blue('Blue'),
  green('Green'),
  grey('Grey');

  const ColorChoice(this.label);
  final String label;
}

class MenusBackDemo extends StatefulWidget {
  const MenusBackDemo({super.key});

  @override
  State<MenusBackDemo> createState() => _MenusBackDemoState();
}

class _MenusBackDemoState extends State<MenusBackDemo> {
  final TextEditingController _controller = TextEditingController();
  ColorChoice? _selected = ColorChoice.blue;
  int _backTaps = 0;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final List<DropdownMenuEntry<ColorChoice>> entries = <DropdownMenuEntry<ColorChoice>>[];
    for (final ColorChoice c in ColorChoice.values) {
      entries.add(
        DropdownMenuEntry<ColorChoice>(
          value: c,
          label: c.label,
          enabled: c != ColorChoice.grey,
        ),
      );
    }

    return DefaultTextStyle(
      style: const TextStyle(fontSize: 12),
      textAlign: TextAlign.center,
      child: Column(
        children: <Widget>[
          Text('> selected=${_selected?.label ?? 'none'} back=$_backTaps'),
          BackButton(
            onPressed: () {
              setState(() {
                _backTaps += 1;
              });
            },
          ),
          const BackButton(),
          DropdownMenu<ColorChoice>(
            controller: _controller,
            initialSelection: ColorChoice.blue,
            label: const Text('Color'),
            enableFilter: true,
            dropdownMenuEntries: entries,
            onSelected: (ColorChoice? next) {
              setState(() {
                _selected = next;
              });
            },
          ),
        ],
      ),
    );
  }
}
