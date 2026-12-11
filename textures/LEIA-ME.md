# Texturas suas

Solte aqui as texturas baixadas, com o nome original. Não precisa renomear nem
escrever lista: o jogo pergunta ao GitHub o que há nesta pasta e usa o que
reconhecer. Pode deixar cada textura na pasta em que ela veio.

O que o jogo usa de cada textura:

- **Cor**: arquivo com `baseColor`, `diff`, `albedo` ou `Color` no nome.
- **Relevo**: arquivo com `normal_gl`, `nor_gl` ou `NormalGL` no nome. Se só
  houver o `normal_dx`, ele também serve.
- O resto (roughness, ambientOcclusion, height, metallic) é ignorado, então
  nem precisa enviar.

O material é escolhido pelo nome em inglês: `grass` vira grama, `sand` areia,
`rock`/`cliff`/`stone` rocha, `cobblestone`/`paving` calçada, `dirt`/`ground`/`mud`
terra, `plaster`/`stucco` reboco, `roof` telhado, `wood`/`planks` madeira,
`bark` casca, `fabric`/`canvas` tecido e `brick` muro.
Se o nome não disser, ponha os arquivos numa pasta com o nome do material
em português: `grama/`, `areia/`, `rocha/`, `calcada/`, `terra/`, `reboco/`,
`telhado/`, `madeira/`, `casca/`, `tecido/` ou `muro/`.

Quando há mais de uma textura para o mesmo material, o jogo usa a que tem
`1k` no nome; se nenhuma tiver, a primeira em ordem alfabética. Cada arquivo
usado é baixado por quem abre o jogo, então as versões `_1k.jpg` ao lado dos
originais 2K existem para o jogo abrir rápido no celular. Os originais ficam
guardados aqui, mas o jogo não baixa eles. Não envie em .zip, porque o jogo
não abre zip.

`manifest.json` lista as versões 1K em uso. O jogo só lê esse arquivo se não
conseguir perguntar ao GitHub o que há na pasta (por exemplo, rodando no seu
computador).

## Em uso agora

| Material | Textura |
| --- | --- |
| grama | grass_05 |
| areia | sand_04 (sand_02 e sand_03 ficam guardadas) |
| rocha | cliff_rocks_08 |
| terra | ground_08 |
| reboco | plaster_wall_01 (pintada com a cor de cada casa) |
| telhado | roof_tiles_02 |
| madeira | wood_planks_04 |
| casca | bark_09 |
| tecido | fabric_05 (roupas e velas) |
| muro | bricks_wall_13 (base do farol) |
| calçada | sem textura enviada, segue a feita por código |

As texturas desta pasta ganham das que estão em `assets/textures/` e das
feitas por código. Material sem textura aqui continua com a versão do código.
