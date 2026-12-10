# Texturas opcionais

O jogo já gera todas as texturas por código (veja `src/shaders/materials.js`).
Esta pasta serve só para trocar alguma delas por uma foto, se você quiser.
Para soltar texturas com o nome original, sem lista, use a pasta `textures/`
na raiz do repositório (veja `textures/LEIA-ME.md`).

1. Coloque aqui a imagem com o nome do material: `grama`, `areia`, `rocha`,
   `calcada`, `terra`, `reboco`, `telhado`, `madeira`, `casca`, `tecido` ou
   `muro` (a base de pedra do farol)
   (por exemplo `rocha.jpg`). Para o relevo, use o mesmo nome com `_normal`
   (por exemplo `rocha_normal.png`, no formato OpenGL).
2. Liste os arquivos em `manifest.json`, assim:

```json
["rocha.jpg", "rocha_normal.png"]
```

A imagem precisa repetir sem emenda (as de licença CC0 da Poly Haven e da
ambientCG já vêm assim). O que não estiver na lista continua sendo gerado.

## O que está aqui agora

- `casca.jpg` e `casca_normal.png`: casca de árvore (bark_09), nos troncos.
- `muro.jpg` e `muro_normal.png`: muro de blocos de pedra (bricks_wall_13), na
  base do farol.

As duas vieram do pacote que o Nícolas enviou em `textures/`, reduzidas para
1024 × 1024. A origem e a licença delas ainda não estão anotadas.
