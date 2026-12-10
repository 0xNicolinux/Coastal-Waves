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
- **Vila costeira**: casas coloniais coloridas com janelas, portas, venezianas e
  telhas de barro, igreja, praça, ruas de paralelepípedo, trilha até o farol, cais
  com postes de luz e barcos que boiam e balançam com as ondas. À noite as janelas
  e os postes acendem.
- **Vegetação**: coqueiros com folhas que balançam com o vento e deixam a luz passar,
  e árvores com copas cheias.
- **Farol** listrado com casa do faroleiro e facho de luz girando, que ilumina o mar,
  a chuva e a ilha à noite e na tempestade.
- **Céu** com sol, pôr do sol, lua, estrelas e nuvens; tempestade com relâmpagos.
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
- **Texturas procedurais**: paralelepípedos, reboco, telhas, madeira, areia com marcas
  de vento, grama e rocha, todas calculadas no shader.
- **Oclusão de contato** no chão perto das casas e **FXAA** contra serrilhado.

### Por que não há modelos 3D baixados

Os modelos e texturas são gerados pelo próprio código, então o projeto não depende
de arquivos de terceiros e continua leve. Se quiser trocar as casas por modelos
prontos de licença livre (CC0, como os pacotes da Kenney ou da Poly Haven), dá para
carregar arquivos glTF no lugar da geometria de `src/village.js`.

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
| `src/geometry.js` | Peças de construção (caixas, telhados, cilindros), o farol e o facho |
| `src/camera.js` | Câmera com mouse, toque e teclado |
| `src/audio.js` | Som com Web Audio |
| `src/post.js` | HDR, bloom, cor de cinema e FXAA |
| `src/gl.js` | Utilitários de WebGL2 |
| `src/shaders/` | Shaders do céu, mar, ilha, vila, farol e chuva |

## Requisitos

Navegador com WebGL2 e suporte a desenhar em texturas de ponto flutuante
(Chrome, Edge, Firefox e Safari recentes). No celular, a qualidade começa em "Baixa" (sem reflexos na tela e com sombras
mais simples). Em "Alta" os reflexos e as sombras ficam mais nítidos.
