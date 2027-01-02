/**
 * The pictures of the board's moves: one sprite shader that draws every piece
 * (a painted mask, a soft light or shadow, a broken ring, torn smoke, a plain
 * field, a broken-off piece of the map itself) and the filter that bends the map for a roar. The pieces are mixed in
 * linear light and written out as the screen's own colours, since Foundry's
 * canvas is drawn that way.
 */

/** Which piece a sprite is, by its `k`. */
export const KIND = Object.freeze({ mask: 0, soft: 2, ring: 4, field: 5, smoke: 6, face: 7, floor: 8 });

export const SPRITE_VERT = `#version 300 es
precision highp float;
in vec2 aPos; in vec2 aUv;
uniform mat3 projectionMatrix; uniform mat3 translationMatrix;
uniform vec2 uAt, uHalf; uniform float uTurn, uPath, uGrid;
out vec2 v; out vec2 wp;
void main(){
  vec2 p;
  if(uPath>.5){ p=aPos; v=aUv; }
  else { vec2 q=aPos*uHalf; float s=sin(uTurn),c=cos(uTurn); p=uAt+vec2(q.x*c-q.y*s,q.x*s+q.y*c); v=aPos*.5+.5; }
  wp=p; gl_Position=vec4((projectionMatrix*translationMatrix*vec3(p*uGrid,1.)).xy,0.,1.);
}`;

export const SPRITE_FRAG = `#version 300 es
precision highp float;
in vec2 v; in vec2 wp; out vec4 o;
uniform sampler2D uTex, uNoise, uFloor; uniform vec4 uFloorAt; uniform vec4 uCell, uCh; uniform vec3 uTint, uTint2;
uniform float uA, uE, uSoft, uAdd, uLo, uKind, uMode, uF1, uF2, uF3, uF4;
float N(vec2 p){ return texture(uNoise,p).g; }
vec3 scr(vec3 c){ c=max(c,0.); c=c/(1.+max(c-.62,vec3(0.))*.9); return pow(c,vec3(.4545)); }
void main(){
  vec3 col=uTint; float al=uA;
  if(uKind<.5){
    vec2 u=v; if(uF1>0.) u+=uF1*(vec2(N(wp*.11),N(wp.yx*.11+7.3))-.5);
    if(u.x<0.||u.y<0.||u.x>1.||u.y>1.) discard;
    float m=dot(texture(uTex,mix(uCell.xy,uCell.zw,u)),uCh), n=N(wp*.17+uF4);
    float k=smoothstep(0.,uSoft,m-uE*(.25+1.3*n));
    if(uF2>0.) k*=smoothstep(uF2,uF2-.12,v.x+(n-.5)*.16);
    al*=k; col=mix(uTint2,uTint,smoothstep(0.,1.,m))*(uLo+(1.-uLo)*m);
  } else if(uKind<2.5){
    al*=pow(max(0.,1.-length(v*2.-1.)),uSoft);
  } else if(uKind<4.5){
    vec2 d=v*2.-1.; float r=length(d), n=N(d*.16+uF4), n2=N(vec2(atan(d.y,d.x)*.4,uF4)), w=uF2*(.5+n2);
    al*=smoothstep(w,0.,abs(r-uF1-(n-.5)*.12))*step(r,1.)*smoothstep(uF3,uF3+.25,n2+.25);
  } else if(uKind>7.5){
    // A piece of the floor wherever it has been carried: cut by a painted mask, showing the map from where it was
    // (centre uF1 and uF2, half size uF3, turn uF4).
    float m=dot(texture(uTex,mix(uCell.xy,uCell.zw,v)),uCh); vec2 q=(v*2.-1.)*uF3, g=vec2(uF1,uF2)+vec2(q.x*cos(uF4)-q.y*sin(uF4),q.x*sin(uF4)+q.y*cos(uF4));
    al*=smoothstep(0.,uSoft,m-uE);
    vec3 map=pow(texture(uFloor,clamp((g-uFloorAt.xy)/uFloorAt.zw,0.,1.)).rgb,vec3(2.2));
    col=mix(uTint2,map*uTint*(uLo+(1.-uLo)*m*1.6),smoothstep(.1,.45,m));
  } else if(uKind>6.5){
    // A token's own picture, or one of its seven pieces (uF3), greying (uF2), darkening (uF1) and eaten away (uE).
    vec2 d=v*2.-1.; float n=N(v*.3+uF4);
    if(uF3>0.){ float g=atan(d.y,d.x)/6.2831853+.5+(n-.5)*.13; if(abs(floor(g*7.)-(uF3-1.))>.5) discard; }
    vec4 c=texture(uTex,mix(uCell.xy,uCell.zw,v)); if(c.a<.004) discard;
    float left=smoothstep(0.,.08,n*.8+.12+length(d)*.1-uE*1.15), ember=smoothstep(.16,0.,n*.8+.12+length(d)*.1-uE*1.15)*step(.01,uE);
    vec3 q=mix(c.rgb/c.a,vec3(dot(c.rgb/c.a,vec3(.3,.59,.11))),uF2)*(1.-uF1)+vec3(.75,.2,.03)*ember;
    float w=c.a*al*left; o=vec4(min(q,1.)*w,w); return;
  } else if(uKind>5.5){
    vec2 d=v*2.-1.; float r=length(d); if(r>1.) discard;
    vec2 p=d*.13+uF4*vec2(1.7,2.9), wr=(vec2(N(p*1.3),N(p.yx*1.3+.4))-.5)*.22;
    float n=N(p+wr)*.62+N(p*2.3-wr)*.38, n2=N(p+wr+vec2(.02,.03))*.62+N(p*2.3-wr+vec2(.03,.045))*.38;
    float den=(1.-r*r)*1.15+(n-.5)*1.5*(.35+r)-uE*1.5;
    al*=smoothstep(0.,uSoft,den)*smoothstep(1.,.8,r);
    col=mix(uTint2,uTint,clamp(.5+(n-n2)*3.2-dot(d,vec2(.42,.55))*.5,0.,1.));
  }
  // With the multiply blend an alpha of 0 adds light to what is there and an alpha of 1 darkens it.
  if(uMode>1.5) o=vec4(pow(mix(vec3(1.),max(col,0.),al),vec3(.4545)),1.);
  else if(uMode>.5) o=vec4(min(pow(1.+col*al,vec3(.4545))-1.,vec3(1.)),0.);
  else o=vec4(scr(col)*al,al*(1.-uAdd));
}`;

export const RIPPLE_FRAG = `
precision highp float;
varying vec2 vTextureCoord;
uniform sampler2D uSampler; uniform highp vec4 inputSize; uniform highp vec4 outputFrame; uniform highp vec4 inputClamp;
uniform vec4 uRing[4]; uniform float uPower[4];
void main(){
  vec2 at=vTextureCoord*inputSize.xy+outputFrame.xy, off=vec2(0.);
  for(int i=0;i<4;i++){
    if(uPower[i]==0.) continue;
    vec2 d=at-uRing[i].xy; float r=length(d)+1e-3, x=(r-uRing[i].z)/uRing[i].w;
    off+=d/r*uPower[i]*sin(x*4.)*exp(-x*x)*smoothstep(0.,uRing[i].w,r);
  }
  gl_FragColor=texture2D(uSampler,clamp(vTextureCoord-off*inputSize.zw,inputClamp.xy,inputClamp.zw));
}`;
