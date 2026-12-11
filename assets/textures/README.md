# Texturas

Tudo de textura do jogo fica nesta pasta:

```
assets/textures/
├── areia/  casca/  grama/  madeira/  muro/  reboco/
│   rocha/  tecido/  telhado/  terra/      ← o que o jogo usa (1K, leve)
│     cor.jpg  normal.jpg  altura.png  ao.jpg  rugosidade.jpg
├── originais/                             ← os pacotes 2K completos, guardados
│     bark_09_2k/  bricks_wall_13_2k/  ...
├── manifest.json                          ← lista dos arquivos em uso
└── README.md
```

## O que cada arquivo faz

| Arquivo | Para quê |
| --- | --- |
| `cor.jpg` | a cor da superfície |
| `normal.jpg` | o relevo fino que pega luz (normal map no formato OpenGL) |
| `altura.png` | a altura de cada ponto: o jogo "afunda" as frestas (parallax) e faz o relevo dar sombra nele mesmo |
| `ao.jpg` | oclusão: escurece frestas e cantos onde a luz do céu não chega |
| `rugosidade.jpg` | quanto a superfície brilha (escuro brilha, claro é fosco) |

Os arquivos daqui são versões de 1024×1024 feitas a partir dos originais 2K,
para o jogo abrir rápido no celular. A pasta `originais/` guarda os pacotes
completos e o jogo não baixa nada de lá.

## Em uso agora

| Material | Pacote | Onde aparece |
| --- | --- | --- |
| grama | grass_05 (sem altura e sem AO: o jogo tira a altura da cor) | chão de grama |
| areia | sand_04 (sand_02 e sand_03 ficam guardadas) | praia |
| rocha | cliff_rocks_08 | encostas e pedras |
| terra | ground_08 | trilhas |
| reboco | plaster_wall_01 (pintada com a cor de cada casa) | paredes |
| telhado | roof_tiles_02 | telhados |
| madeira | wood_planks_04 | cais e barcos |
| casca | bark_09 | troncos |
| tecido | fabric_05 (sem AO) | roupas e velas |
| muro | bricks_wall_13 | base do farol |
| calçada | nenhum: continua a feita por código | ruas |

Material sem pasta aqui usa a textura desenhada por código
(`src/shaders/materials.js`), que também tem altura, oclusão e rugosidade.

## Para trocar ou adicionar uma textura

1. Crie (ou abra) a pasta com o nome do material: `grama`, `areia`, `rocha`,
   `calcada`, `terra`, `reboco`, `telhado`, `madeira`, `casca`, `tecido` ou `muro`.
2. Ponha ali os mapas. Pode usar os nomes acima ou o nome original do pacote
   (`..._baseColor_...`, `..._normal_gl_...`, `..._height_...`,
   `..._ambientOcclusion_...`, `..._roughness_...`). Se houver mais de um do
   mesmo tipo, vale o que tem `1k` no nome.
3. Prefira 1K. O jogo reduz tudo para 1024 de qualquer jeito, então um 2K só
   deixa o carregamento mais lento.
4. No GitHub Pages o jogo acha os arquivos sozinho. Para rodar no computador,
   acrescente os arquivos em `manifest.json`.

A imagem precisa repetir sem emenda (as de licença CC0 da Poly Haven e da
ambientCG já vêm assim). Não envie em .zip, porque o jogo não abre zip.
