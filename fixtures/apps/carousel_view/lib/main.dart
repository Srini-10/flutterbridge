import 'package:flutter/material.dart';

void main() => runApp(
  MaterialApp(
    theme: ThemeData(colorSchemeSeed: const Color(0xFF6750A4)),
    home: const Scaffold(body: CarouselViewDemo()),
  ),
);

class CarouselViewDemo extends StatefulWidget {
  const CarouselViewDemo({super.key});

  @override
  State<CarouselViewDemo> createState() => _CarouselViewDemoState();
}

class _CarouselViewDemoState extends State<CarouselViewDemo> {
  int _lastTapped = -1;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: <Widget>[
        Text('> tapped=$_lastTapped'),
        ConstrainedBox(
          constraints: const BoxConstraints.tightFor(height: 150),
          child: CarouselView(
            itemExtent: 180,
            shrinkExtent: 100,
            itemSnapping: true,
            onTap: (int index) {
              setState(() {
                _lastTapped = index;
              });
            },
            children: const <Widget>[
              Center(child: Text('Item 0')),
              Center(child: Text('Item 1')),
              Center(child: Text('Item 2')),
            ],
          ),
        ),
      ],
    );
  }
}
