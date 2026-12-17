import 'package:flutter/material.dart';

void main() => runApp(
  MaterialApp(
    theme: ThemeData(colorSchemeSeed: const Color(0xFF6750A4)),
    home: const Scaffold(body: ControlsDemo()),
  ),
);

enum Calendar { day, week, month }

class ControlsDemo extends StatefulWidget {
  const ControlsDemo({super.key});

  @override
  State<ControlsDemo> createState() => _ControlsDemoState();
}

class _ControlsDemoState extends State<ControlsDemo> {
  bool favorite = false;
  bool? checked = false;
  bool chipSelected = false;
  int deletedCount = 0;
  Calendar view = Calendar.day;
  Set<Calendar> multi = <Calendar>{Calendar.day, Calendar.month};

  @override
  Widget build(BuildContext context) {
    return RepaintBoundary(
      child: Column(
        children: <Widget>[
          Text('> fav=$favorite'),
          IconButton(
            isSelected: favorite,
            icon: const Text('Off'),
            selectedIcon: const Text('On'),
            onPressed: () {
              setState(() {
                favorite = !favorite;
              });
            },
          ),
          Text('> chip=$chipSelected del=$deletedCount'),
          InputChip(
            label: const Text('Tag'),
            selected: chipSelected,
            onSelected: (bool next) {
              setState(() {
                chipSelected = next;
              });
            },
            deleteIcon: const Text('Del'),
            onDeleted: () {
              setState(() {
                deletedCount += 1;
              });
            },
          ),
          Text('> seg=${view.name} multi=${multi.length} first=${multi.first.name}'),
          SegmentedButton<Calendar>(
            segments: const <ButtonSegment<Calendar>>[
              ButtonSegment<Calendar>(value: Calendar.day, label: Text('Day')),
              ButtonSegment<Calendar>(value: Calendar.week, label: Text('Week')),
              ButtonSegment<Calendar>(value: Calendar.month, label: Text('Month')),
            ],
            selected: <Calendar>{view},
            onSelectionChanged: (Set<Calendar> next) {
              setState(() {
                view = next.first;
              });
            },
          ),
          SegmentedButton<Calendar>(
            segments: const <ButtonSegment<Calendar>>[
              ButtonSegment<Calendar>(value: Calendar.day, label: Text('M-Day')),
              ButtonSegment<Calendar>(value: Calendar.week, label: Text('M-Week')),
              ButtonSegment<Calendar>(value: Calendar.month, label: Text('M-Month')),
            ],
            selected: multi,
            multiSelectionEnabled: true,
            onSelectionChanged: (Set<Calendar> next) {
              setState(() {
                multi = next;
              });
            },
          ),
          CheckboxListTile(
            tristate: true,
            value: checked,
            title: const Text('> tile'),
            subtitle: const Text('> sub'),
            onChanged: (bool? next) {
              setState(() {
                checked = next;
              });
            },
          ),
        ],
      ),
    );
  }
}
