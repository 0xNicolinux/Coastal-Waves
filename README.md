# Coastal Waves

Simulador de ondas do mar e do litoral em tempo real, direto no navegador (WebGL2).
Uma ilha suave com praias, uma vila de pescadores na enseada e um farol na ponta,
cercada por um mar que muda com o vento, a hora do dia e o tempo.

## O que tem

- **Mar aberto por FFT (método de Tessendorf)**: espectro JONSWAP com direção do vento,
  em três escalas ao mesmo tempo (ondulação de 320 m, ondas de 48 m e marolas de 9 m),
  para o mar ter detalhe de perto e não mostrar repetição de longe.
- **Cristas pontudas e espuma**: deslocamento horizontal das ondas e espuma onde a
  superfície dobra, que se acumula e some aos poucos.
- **Ondas na costa**: as ondas crescem no raso, inclinam para a praia e quebram;
  a espuma sobe e desce na areia molhada.
- **Ilha gerada por código**: contorno suave com uma enseada e uma ponta, praias
  largas, colinas baixas, fundo do mar com plataforma rasa e cáusticas na areia
  debaixo d'água.
- **Vila costeira**: quatro fileiras de casas coloniais coloridas com janelas, portas,
  venezianas, telhas de barro, varandas e chaminés que soltam fumaça; igreja, praça com
  feira de barracas de lona, ruas de paralelepípedo, postes e bancos na orla, varais de
  rede na areia, caixotes e barris no cais, sítios cercados no morro e trilha do farol
  com cerca. À noite as janelas e os postes acendem.
- **Barcos de pesca e jangadas**: cascos com curvatura de verdade, bancos, motor de
  popa, redes, boias e cabine nos maiores; jangadas de troncos com vela triangular
  que enche e tremula com o vento. Todos boiam, sobem e descem e jogam de bordo a
  bordo com as ondas (mais na tempestade); algumas jangadas e um barco a motor ficam
  velejando em volta da enseada.
- **Gente**: personagens 3D do pacote KayKit Adventurers (CC0), animados na placa
  de vídeo, cada um com sua rotina: pescadores no cais que de tempos em tempos lançam
  a linha, pescadores de tarrafa com os pés na água, jangadeiros, feirantes arrumando
  as barracas, rodas de conversa, gente passeando e correndo pela orla, pela praça e
  pelas ruas de trás. À noite e na chuva boa parte vai para casa.
- **Bichos e fumaça**: gaivotas circulando sobre a enseada, batendo as asas e planando,
  e fumaça das chaminés que sobe e vai com o vento.
- **Vegetação**: moitas, pedras na beira da água e nos morros, coqueiros com folhas que balançam com o vento e deixam a luz passar,
  árvores com tronco, galhos e copa de folhas recortadas, e um gramado de folhas
  finas de verdade em volta da câmera (densas perto, mais espaçadas longe) que
  ondulam com as rajadas.
- **Farol** listrado com casa do faroleiro e facho de luz girando, que ilumina o mar,
  a chuva e a ilha à noite e na tempestade.
- **Céu** com sol, pôr do sol, lua e estrelas; tempestade com relâmpagos.
- **Nuvens volumétricas**: uma camada de nuvens 3D calculada por ray marching, com
  luz do sol atravessando, bordas claras contra o sol e base escura; elas andam com
  o vento, engrossam na tempestade e fazem sombra no chão e no mar.
- **Chuva de verdade**: milhares de gotas em 3D que caem na velocidade certa, inclinam
  com o vento, ficam atrás das coisas e acendem com o farol e os relâmpagos; anéis de
  gotas no mar; chão, telhados e paredes ficam molhados e brilhantes.
- **Som gerado na hora** (arrebentação, vento e trovões), sem arquivos de áudio.

### Técnicas de renderização (as mesmas usadas em jogos)

- **HDR**: a cena inteira é calculada com luz "real", acima do branco da tela.
- **Bloom**: luzes fortes (sol, lâmpadas, reflexos) espalham um brilho suave.
- **Curva de cor ACES**, exposição automática pelo horário, correção de cor e vinheta.
- **Sombras do sol** com mapa de sombras filtrado (PCF): casas, árvores e o farol
  fazem sombra no chão, no mar e uns nos outros.
- **Reflexos na tela (SSR)**: o mar reflete a vila, o farol e a ilha.
- **Refração e absorção da água**: dá para ver o fundo no raso, e a cor muda com a
  profundidade (turquesa na areia, azul-escuro no fundo).
- **Luz atravessando as ondas** (subsurface) e brilho do sol e da lua na água.
- **Raios de sol (god rays)**: feixes de luz na névoa, cortados pela sombra das
  casas, das árvores e das nuvens (ray marching em meia resolução).
- **Texturas com relevo de verdade**: cada material tem cor, normal map,
  altura, oclusão (AO) e rugosidade. A altura é usada em parallax occlusion
  mapping (as frestas afundam e o relevo faz sombra nele mesmo) e a rugosidade
  num brilho físico (GGX). As fotos ficam em `assets/textures/<material>/`
  (veja `assets/textures/README.md`); o que não tiver foto é desenhado por
  shaders e guardado no navegador (IndexedDB).
- **Grama de perto**: folhas de verdade, finas, curvas e com ponta, que
  balançam com o vento, pegam a cor da textura do chão e somem nela de longe.
- **Oclusão de contato** no chão perto das casas e **FXAA** contra serrilhado.

### Modelos e texturas

A ilha, a vila, os barcos e as árvores são gerados pelo próprio código. As fotos dos
materiais ficam em `assets/textures/` e os personagens em `assets/characters/`
(veja o README de cada pasta).

### Créditos

- Personagens: [KayKit Adventurers 2.0](https://kaylousberg.com) por Kay Lousberg,
  licença CC0 (`assets/characters/KayKit_Adventurers_2.0_FREE/License.txt`).
- Ideias adaptadas do [World Turtle](https://github.com/crossps/world-turtle-3js)
  (Copyright (c) 2026 crossps, licença MIT): o peso da luz dentro das nuvens e
  o tom frio nas sombras e quente nas luzes. Aviso da licença MIT em
  `LICENSES/world-turtle-MIT.txt`.
- As skills em `.claude/skills` e os guias em `.claude/docs` vêm do
  [Claude Code Game Studios](https://github.com/Donchitos/Claude-Code-Game-Studios)
  (Copyright (c) 2026 Donchitos, licença MIT). Servem de método para as rodadas
  de refino. Aviso da licença em `LICENSES/claude-code-game-studios-MIT.txt`.

## Como abrir

O código usa módulos JavaScript, então precisa ser servido por um servidor
(abrir o `index.html` direto do disco não funciona). Qualquer um serve:

```bash
npx serve .
# ou
python3 -m http.server 8000
```

Depois abra o endereço que aparecer (por exemplo `http://localhost:8000`).

Também funciona no GitHub Pages: em **Settings → Pages**, escolha a branch `main` e a pasta `/ (root)`.

## Controles

- Arrastar: girar a câmera
- Botão direito ou Shift + arrastar: mover
- Roda do mouse ou pinça: zoom
- Teclado: `W A S D` para andar, `Q`/`E` para girar, `R`/`F` para zoom

O painel tem clima pronto (manhã, pôr do sol, noite, tempestade), vistas prontas
(ilha, vila, praia, farol, mar aberto), hora do dia,
vento, direção do vento, tempestade, altura das ondas, pontas das cristas, som
e qualidade gráfica.

## Organização do código

| Arquivo | O que faz |
| --- | --- |
| `src/main.js` | Junta tudo: laço de desenho, clima, painel |
| `src/ocean-fft.js` | Espectro do mar e FFT na placa de vídeo |
| `src/island.js` | Gera a ilha suave, a distância até a costa e o lugar do farol |
| `src/village.js` | Vila, igreja, cais, barcos, coqueiros, árvores e o mapa de ruas |
| `src/geometry.js` | Peças de construção (caixas, telhados, cilindros), o farol, o facho e a grama |
| `src/textures.js` | Gera as texturas dos materiais, guarda no navegador e lê fotos opcionais |
| `src/characters.js` | Carrega e desenha os personagens KayKit (animação na placa de vídeo) |
| `tools/build_characters.py` | Converte o pacote KayKit nos arquivos `assets/characters/personagens.*` |
| `src/noise3d.js` | Ruído 3D das nuvens |
| `src/camera.js` | Câmera com mouse, toque e teclado |
| `src/audio.js` | Som com Web Audio |
| `src/post.js` | HDR, bloom, cor de cinema e FXAA |
| `src/gl.js` | Utilitários de WebGL2 |
| `src/shaders/` | Shaders do céu, nuvens, mar, ilha, vila, pessoas, grama, farol, chuva e texturas |

## Requisitos

Navegador com WebGL2 e suporte a desenhar em texturas de ponto flutuante
(Chrome, Edge, Firefox e Safari recentes). No celular, a qualidade começa em "Baixa" (sem reflexos na tela nem raios de sol,
nuvens mais simples, menos grama, menos gente e texturas menores). Em "Alta" tudo fica mais nítido.
