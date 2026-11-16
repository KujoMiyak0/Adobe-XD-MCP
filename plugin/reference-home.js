// Native XD authoring entry point for the user-supplied homepage reference.
// Photographs are ImageFill assets; UI text, shapes and icon paths stay editable.
function drawReferenceHomepage(selection, root) {
  const sg = require('scenegraph');
  const design = require('./reference-home-design.js');
  const images = {};
  Object.keys(design.assets).forEach(function (key) {
    images[key] = new sg.ImageFill(design.assets[key]);
  });
  let right = 430;
  const names = [];
  root.children.forEach(function (child) {
    names.push(child.name);
    const b = child.boundsInParent;
    if (b) right = Math.max(right, b.x + b.width);
  });
  let name = design.name;
  let suffix = 2;
  while (names.indexOf(name) >= 0) name = design.name + ' ' + suffix++;

  const artboard = new sg.Artboard();
  artboard.name = name;
  artboard.width = design.width;
  artboard.height = design.height;
  artboard.viewportHeight = design.height;
  artboard.fill = new sg.Color('#ffffff');
  root.addChild(artboard);
  artboard.moveInParentCoordinates(right + 120, 0);

  design.nodes.forEach(function (item) {
    let node;
    if (item.type === 'text') {
      node = new sg.Text();
      node.text = item.text;
      node.fontFamily = item.fontFamily || design.fontFamily;
      node.fontStyle = item.bold ? 'Bold' : 'Regular';
      node.fontSize = item.fontSize;
      node.fill = new sg.Color(item.color);
    } else if (item.type === 'path') {
      node = new sg.Path();
      node.pathData = item.pathData;
    } else if (item.type === 'ellipse') {
      node = new sg.Ellipse();
      node.radiusX = item.width / 2;
      node.radiusY = item.height / 2;
    } else {
      node = new sg.Rectangle();
      node.width = item.width;
      node.height = item.height;
      if (item.radius) node.setAllCornerRadii(item.radius);
    }
    node.name = item.name;
    if (item.type === 'image') node.fill = images[item.asset];
    else if (item.type !== 'text' && item.fill) node.fill = new sg.Color(item.fill);
    if (item.stroke) {
      node.stroke = new sg.Color(item.stroke);
      node.strokeWidth = item.strokeWidth || 1;
    }
    artboard.addChild(node);
    node.moveInParentCoordinates(item.x, item.y);
  });
  selection.items = [artboard];
  return { artboardGuid: artboard.guid, name: name, width: design.width, height: design.height, layerCount: design.nodes.length, imageCount: Object.keys(design.assets).length };
}

module.exports = { drawReferenceHomepage: drawReferenceHomepage };
