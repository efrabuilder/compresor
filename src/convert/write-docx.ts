import {
  AlignmentType, BorderStyle, Document, HeadingLevel, ImageRun, LevelFormat, Packer, Paragraph, Table,
  TableCell, TableRow, TextRun, WidthType,
} from 'docx';
import { Block, DocModel, Run } from './model';

const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
const MAX_IMAGE_WIDTH = 600;

function textRuns(runs: Run[], extra: { bold?: boolean } = {}): TextRun[] {
  return runs.flatMap((r) => r.text.split('\n').map((line, i) =>
    new TextRun({ text: line, break: i ? 1 : 0, bold: r.bold || extra.bold, italics: r.italic })));
}

export async function writeDocx(model: DocModel): Promise<Uint8Array> {
  const numbering: { reference: string; levels: object[] }[] = [
    { reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] },
  ];
  let ordered = 0;

  const children: (Paragraph | Table)[] = [];
  const add = (block: Block) => {
    switch (block.type) {
      case 'heading':
        children.push(new Paragraph({ heading: HEADINGS[block.level - 1], children: textRuns(block.runs) }));
        break;
      case 'paragraph':
        children.push(new Paragraph({ spacing: { after: 120 }, children: textRuns(block.runs) }));
        break;
      case 'list': {
        const reference = block.ordered ? `numbers-${ordered++}` : 'bullets';
        if (block.ordered) {
          numbering.push({ reference, levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] });
        }
        for (const item of block.items) children.push(new Paragraph({ numbering: { reference, level: 0 }, children: textRuns(item) }));
        break;
      }
      case 'table': {
        const cols = Math.max(1, ...block.rows.map((r) => r.length));
        children.push(new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: block.rows.map((row, i) => new TableRow({
            tableHeader: !!block.header && i === 0,
            children: Array.from({ length: cols }, (_, c) => new TableCell({
              children: [new Paragraph({ children: [new TextRun({ text: row[c] ?? '', bold: !!block.header && i === 0 })] })],
            })),
          })),
        }));
        children.push(new Paragraph({ children: [] }));
        break;
      }
      case 'image': {
        const scale = Math.min(1, MAX_IMAGE_WIDTH / (block.width || 1));
        children.push(new Paragraph({
          children: [new ImageRun({
            type: block.mime === 'image/png' ? 'png' : 'jpg',
            data: block.data,
            transformation: { width: Math.max(1, Math.round(block.width * scale)), height: Math.max(1, Math.round(block.height * scale)) },
            altText: { name: 'imagen', description: 'imagen', title: 'imagen' },
          })],
        }));
        break;
      }
      case 'code':
        for (const line of block.text.split('\n')) children.push(new Paragraph({ children: [new TextRun({ text: line, font: 'Courier New', size: 20 })] }));
        break;
      case 'rule':
        children.push(new Paragraph({ border: { bottom: { color: 'auto', space: 1, style: BorderStyle.SINGLE, size: 6 } }, children: [] }));
        break;
    }
  };
  model.blocks.forEach(add);
  if (!children.length) children.push(new Paragraph({ children: [] }));

  const doc = new Document({
    title: model.title,
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
    numbering: { config: numbering as never },
    sections: [{ children }],
  });
  return new Uint8Array(await Packer.toArrayBuffer(doc));
}
