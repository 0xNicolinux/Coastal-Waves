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

Prefira as versões 1K ou 2K em JPG: cada arquivo é baixado por quem abre o
jogo, e imagens grandes demoram no celular. Não envie em .zip, porque o jogo
não abre zip.

As texturas desta pasta ganham das que estão em `assets/textures/` e das
feitas por código. Material sem textura aqui continua com a versão do código.
