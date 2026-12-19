/**
 * The level 1 hero abilities' looks: Mending (a Recovery spent on an ally),
 * Rally (an edge or a surge given), Judgment (a mark), and Mind spike (a
 * psionic strike), approved on the "Level 1 hero abilities" page and made
 * into see-through overlays the way the blows were (_spell-fx-blow-shader.mjs,
 * whose head, sprites, tail shape and dust they share). The page's floor,
 * tokens, token shadows, lights on the floor, the floor's bending and the grim
 * grade are left out: what an effect writes on the floor is run from black and
 * from white to become a decal kept off both token discs, and what it adds to
 * the floor (a warm pool, an ember light) is kept as light. Positions are the
 * page's pixels along the line from caster to target, the way the blows are.
 *
 * Light that helps is warm, dim and pale and sits on edges; light that harms
 * is cold or bruised; nothing flashes more than three times a second.
 * The shapes read one atlas, assets/fx/level-one.png (red a sigil, green a
 * ring of thorns, blue a ring of iron shards, all centred); without it each
 * draws a code-only stand-in.
 */

import { PHYS_PART } from './_spell-fx-blow-shader.mjs';

/** The atlas, clamped so its cells never wrap into each other. */
export const LEVEL1_TEXTURES = Object.freeze([{ name: 'level-one.png', clamp: true }]);

// The page's atlas by its names.
const COMMON = `
#define tx5 fxTex0
#define hasTex5 fxHas0
uniform vec2 shk;uniform float kb;
const float TF=2.2;
vec2 Nn;float fd;
`;

const LIB = `
float sdSeg(vec2 p,vec2 a,vec2 b){vec2 pa=p-a,ba=b-a;return length(pa-ba*sat(dot(pa,ba)/dot(ba,ba)));}
void shade(float a){smoke(vec3(0.),a);}
// A bent path from a to b: x the distance to it, y how far along it the nearest point is (0 to 1).
vec2 arcD(vec2 p,vec2 a,vec2 b,float bend){vec2 d=b-a;vec2 n=vec2(-d.y,d.x)/max(length(d),1e-3);vec2 best=vec2(1e9,0.);vec2 pr=a;
 for(int i=1;i<=14;i++){float k=float(i)/14.;vec2 c=mix(a,b,k)+n*bend*4.*k*(1.-k);vec2 pa=p-pr,ba=c-pr;float hh=sat(dot(pa,ba)/dot(ba,ba));float dd=length(pa-ba*hh);
  if(dd<best.x)best=vec2(dd,(float(i-1)+hh)/14.);pr=c;}return best;}
vec2 arcAt(vec2 a,vec2 b,float bend,float k){vec2 d=b-a;vec2 n=vec2(-d.y,d.x)/max(length(d),1e-3);return mix(a,b,k)+n*bend*4.*k*(1.-k);}
// One mask of the atlas, centred on c, R pixels from the middle to the edge, turned by a.
float m5(int ch,vec2 r,float R,float a){vec2 u=rot(a)*r/(2.*R)+.5;if(u.x<0.||u.y<0.||u.x>1.||u.y>1.)return 0.;vec4 v=texture(tx5,u);return ch==0?v.r:ch==1?v.g:v.b;}
`;

// A mote of pale light that drifts and fades; soft, never a sparkle.
const MOTE = `
void mote(vec2 o,vec2 v,float age,float life,float sz,vec3 c,out vec2 pos,out vec2 ax,out float hw,out vec4 col){
 hw=0.;col=vec4(0.);pos=o;ax=vec2(1.,0.);if(age<0.||age>life)return;float k=age/life;pos=o+v*age;hw=sz*(.7+.3*sin(k*PI));ax=vec2(hw,0.);
 col=vec4(c,smoothstep(0.,.2,k)*(1.-smoothstep(.45,1.,k)));}
`;

/**
 * Each look's pieces: common (timing and the lights), the scene (the floor
 * marks and the picture) and the sprites (where each one sits).
 */
export const LEVEL1_PIECES = Object.freeze({
  mend: Object.freeze({ count: 58, common: COMMON + `

const float TG=.55,TA=.86,AMB=.42;
float g,h;
void setup(){Nn=vec2(-D.y,D.x);fd=1.-smoothstep(TF,2.8,t);g=seg(t,0.,TG);h=t-TA;}
vec3 wc(){return vec3(1.,.7,.4);}
// A heartbeat: quick to swell, slower to ebb.
float beat(float x){return x<0.?0.:exp(-x*8.)*(1.-exp(-x*40.));}
float pulse(){return beat(h)+.6*beat(h-.36);}
void lights(out vec3 l1p,out vec3 l1c,out vec3 l2p,out vec3 l2c){
 l1p=vec3(B+vec2(-8.,-10.),34.);l1c=wc()*(1.*pulse()+.45*seg(t,TA-.06,TA+.12)*exp(-max(h,0.)*1.3))*fd;
 l2p=vec3(F,20.);l2c=wc()*1.3*g*g*exp(-max(t-TG,0.)*5.);}
`, scene: LIB + `

const float BEND=-12.;
vec2 T0(){return F+D*4.;}
vec2 T1(){return B-D*(TR+3.);}
void ground(vec2 q,float hgt,inout vec3 alb,inout vec3 gem,inout vec3 n,inout float wet){
 if(h<0.)return;vec2 r=q-B;float d=length(r);float an=atan(r.y,r.x);
 // A low wave of warmth runs out over the stones and is eaten away, unevenly round the ring.
 float er=nt(q*.012+seed).g,er2=nt(vec2(an*1.3,seed)).r;float R=TR+5.+40.*(1.-exp(-h*3.4));
 float wave=exp(-pow((d-R)/(4.+h*8.),2.))*smoothstep(.35,.7,er*.8+er2*.6-h*.4);
 // A warm pool under the ally that cools last, from its rim inward.
 float pool=smoothstep(TR+30.-26.*seg(h,.4,1.5),TR,d+(er-.5)*26.)*seg(h,0.,.25);
 gem+=vec3(1.,.5,.2)*(wave*.2*exp(-h*1.6)+pool*.06*exp(-h*.9))*fd*(.75+.5*er);}
// One wound across the ally: a ragged dark gash that closes from one end along a burning seam, leaving a thin scar.
void wound(vec2 p,vec2 a,vec2 b,float w0,float ts,float sd){
 vec2 ba=b-a;float L=length(ba);vec2 u=ba/L;float k=sat(dot(p-a,u)/L);float d=abs(dot(p-a,vec2(-u.y,u.x)));if(dot(p-a,u)<-3.||dot(p-a,u)>L+3.)return;
 float rag=(nt(vec2(k*L*.09,sd)).r-.5)*1.6+(nt(vec2(k*L*.33,sd+.3)).g-.5)*.7;float taper=sin(PI*k);
 float s=sat((t-ts)/.42);s=s*s*(3.-2.*s);float closed=step(k,s);float wid=mix(w0*taper,.45*taper,closed)+rag*taper;
 float cov=smoothstep(wid+.6,wid-.4,d)*step(.08,taper);if(cov<=0.)return;
 vec3 c=mix(vec3(.075,.007,.006),vec3(.025,.003,.003),smoothstep(wid*.5,0.,d));
 smoke(c,cov*mix(.92,.75,closed)*mix(1.,.5,seg(t,TF,2.8))*fd);
 // The seam: pale at the closing point, dimming to a warm scar behind it.
 float front=exp(-pow((k-s)*L/3.5,2.))*step(.001,s)*(1.-step(.999,s));
 g_em+=wc()*cov*(front*1.6+closed*.32*exp(-max(t-ts-.42,0.)*1.6))*fd;}
void body(vec2 p){
 // The healer cups a small warm light that swells as it is called.
 vec2 rf=p-T0();float gl=g*g*exp(-max(t-TG,0.)*9.);g_em+=wc()*(exp(-dot(rf,rf)/(30.+40.*g))*.9+exp(-dot(rf,rf)/700.)*.12)*gl;
 // The thread of breath: a soft warm ribbon with a brighter head, eaten away from its tail.
 float kh=seg(t,TG,TA);kh=kh*kh*(3.-2.*kh);vec2 ad=arcD(p,T0(),T1(),BEND);
 if(t>TG&&ad.x<20.){float tail=max(kh-.55,0.)+seg(t,TA,TA+.35)*.6;float on=step(tail,ad.y)*step(ad.y,kh+.02);
  float along=ad.y*300.;float er=nt(vec2(along*.03-rt*1.7,ad.x*.08)+seed).r;float lk=sat((ad.y-tail)/max(kh-tail,.01));
  float wid=(1.2+3.2*lk*lk)*(1.-seg(t,TA,TA+.3)*.7);float rib=smoothstep(wid,wid*.2,ad.x)*smoothstep(.25,.6,er+lk*.45)*on;
  g_em+=wc()*rib*(.18+.5*lk*lk)*(1.-seg(t,TA+.1,TA+.4));
  vec2 hp=arcAt(T0(),T1(),BEND,kh);vec2 rh=p-hp;g_em+=wc()*exp(-dot(rh,rh)/18.)*.9*step(t,TA+.02)*step(TG,t);}
 // The ally's wounds close.
 vec2 r=p-B;if(length(r)<TR+4.){
  wound(p,B+vec2(-21.,-17.),B+vec2(17.,12.),2.6,TA+.04,seed);
  wound(p,B+vec2(-4.,-27.),B+vec2(22.,-13.),1.7,TA+.16,seed+3.1);
  wound(p,B+vec2(-19.,-3.),B+vec2(-7.,27.),2.2,TA+.27,seed+5.7);}
 // The light is taken in at the token's edge in two beats, never as a whole even ring.
 float d=length(r);float an=atan(r.y,r.x);float br=nt(vec2(an*1.6+seed,rt*.25)).r;
 float rimB=exp(-pow((d-TR-1.)/2.2,2.))*smoothstep(.3,.7,br+.15);float lit=sat(dot(-r/(d+1e-3),vec2(.5,.866))*.8+.4);
 g_em+=wc()*rimB*(pulse()*.9+.12*seg(h,0.,.2)*exp(-max(h-.4,0.)*.9)*fd)*lit;}
`, part: PHYS_PART + MOTE + `

void part(float id,out vec2 pos,out vec2 ax,out float hw,out float kind,out vec4 col,out vec4 prm){
 vec4 r=h4(id+1.),r2=h4(id+71.);prm=vec4(0.);kind=4.;pos=vec2(0.);ax=vec2(1.,0.);hw=0.;col=vec4(0.);
 vec2 F0=F+D*4.;
 if(id<14.){// Drawn in to the healer's hands while the light is called.
  float tb=r.x*(TG-.3);float life=.32+.12*r.y;float an=r.z*TAU;vec2 o=F0+vec2(cos(an),sin(an))*(26.+22.*r.w);
  mote(o,(F0-o)/life*.9,t-tb,life,1.1+.8*r2.x,wc()*.55,pos,ax,hw,col);return;}
 if(id<38.){// Rising off the ally once the light is in: few, slow, drifting up and a little aside.
  float j=id-14.;float tb=TA+.05+j/24.*.9+r.x*.06;float life=.9+.7*r.y;float an=r.z*TAU;vec2 o=B+vec2(cos(an),sin(an))*TR*sqrt(r.w)*.9;
  vec2 v=vec2((r2.x-.5)*14.,-14.-22.*r2.y);mote(o,v,t-tb,life,1.5+1.6*r2.z*r2.z,wc()*(.18+.22*r2.w)*fd,pos,ax,hw,col);
  pos.x+=sin((t-tb)*3.+r.x*6.)*3.;return;}
 // Shed from the thread's head as it goes, falling behind and going out quickly.
 if(id>=58.)return;float j=id-38.;float tb=mix(TG+.04,TA-.04,sat(j/20.+(r.x-.5)*.08));float k0=seg(tb,TG,TA);k0=k0*k0*(3.-2.*k0);
 vec2 dd=B-D*(TR+3.)-F0;vec2 nn=vec2(-dd.y,dd.x)/length(dd);vec2 o=mix(F0,B-D*(TR+3.),k0)+nn*-12.*4.*k0*(1.-k0);
 mote(o+vec2((r2.y-.5)*6.,(r2.w-.5)*6.),vec2((r.z-.5)*26.,(r.w-.5)*26.)-D*10.,t-tb,.2+.25*r.y,.8+.7*r2.x,wc()*(.3+.4*r2.z),pos,ax,hw,col);
}
` }),
  rally: Object.freeze({ count: 60, common: COMMON + `

const float TG=.42,AMB=.42,TW=1.02;
float g;
void setup(){Nn=vec2(-D.y,D.x);fd=1.-smoothstep(TF,2.8,t);g=seg(t,0.,TG);}
vec3 ec(){return vec3(1.,.42,.1);}
// Ember i: when it leaves, when it lands, how its path bends and where on the ally's edge it lands.
float tl(int i){return TG+float(i)*.12;}
float ta(int i){return tl(i)+.27;}
float bendOf(int i){return i==0?-20.:i==1?9.:-6.;}
float angOf(int i){return i==0?-2.2:i==1?2.5:-.95;}
vec2 landAt(int i){float a=angOf(i);return B+vec2(cos(a),sin(a))*(TR+1.);}
float kick(){float s=0.;for(int i=0;i<3;i++){float x=t-ta(i);s+=x>0.?exp(-x*12.):0.;}return s;}
void lights(out vec3 l1p,out vec3 l1c,out vec3 l2p,out vec3 l2c){
 l1p=vec3(B,30.);l1c=ec()*(.8*kick()+.7*seg(t,ta(2),ta(2)+.1)*exp(-max(t-ta(2),0.)*1.1))*fd;
 l2p=vec3(F,18.);l2c=ec()*.9*g*g*exp(-max(t-tl(2),0.)*7.);}
`, scene: LIB + `

void ground(vec2 q,float hgt,inout vec3 alb,inout vec3 gem,inout vec3 n,inout float wet){
 // Once all three are in, the stones under the ally catch a low ember light, broken and uneven, that cools.
 float x=t-ta(2);if(x<0.)return;vec2 r=q-B;float d=length(r);float er=nt(q*.02+seed).r*.7+nt(vec2(atan(r.y,r.x)*1.5,seed)).g*.5;
 gem+=ec()*exp(-pow((d-TR-10.-14.*x)/(6.+6.*x),2.))*smoothstep(.45,.75,er-x*.2)*exp(-x*1.6)*.16*fd;}
void body(vec2 p){
 vec2 r=p-B;float d=length(r);float an=atan(r.y,r.x);
 // Struck at the hand: a hot knot that grows and spits, then empties as the embers leave.
 vec2 rf=p-F;float left=0.;for(int i=0;i<3;i++)left+=step(t,tl(i));
 g_em+=ec()*exp(-dot(rf,rf)/(14.+12.*g))*g*g*(.4+.4*left/3.)*exp(-max(t-tl(2),0.)*9.);
 for(int i=0;i<3;i++){float k=seg(t,tl(i),ta(i));if(k<=0.)continue;
  vec2 P0=F,P1=landAt(i);float bd=bendOf(i);
  // In flight: a short hot head on a thin tail that is gone in a moment.
  if(k<1.){float kk=k*k*(2.-k);vec2 ad=arcD(p,P0,P1,bd);float tail=max(kk-.22,0.);float on=step(tail,ad.y)*step(ad.y,kk);
   float lk=sat((ad.y-tail)/max(kk-tail,.01));g_em+=ec()*smoothstep(.4+1.6*lk,0.,ad.x)*on*lk*lk*.8;
   vec2 hp=arcAt(P0,P1,bd,kk);vec2 rh=p-hp;g_em+=mix(ec(),vec3(1.,.8,.5),.5)*exp(-dot(rh,rh)/5.)*1.3;}
  // Landed: a notch that burns into the edge and stays, a little apart from the others.
  else{float x=t-ta(i);float a=angOf(i)+.08*sin(x*1.3+float(i));vec2 u=vec2(cos(a),sin(a));vec2 c=B+u*(TR+1.5);vec2 rr=p-c;
   vec2 lq=vec2(dot(rr,u),dot(rr,vec2(-u.y,u.x)));float sz=i==1?6.5:5.;
   float nd=min(sdSeg(lq,vec2(-sz*.9,-sz),vec2(sz*.5,0.)),sdSeg(lq,vec2(-sz*.9,sz),vec2(sz*.5,0.)));
   float burn=exp(-x*6.)*1.4+.5*exp(-max(x-.6,0.)*.7);g_em+=ec()*(smoothstep(1.7,.5,nd)+.25*exp(-nd*nd*.08))*burn*fd;
   g_em+=ec()*exp(-dot(rr,rr)/(30.+200.*x))*exp(-x*9.)*.9;}}
 // The edge given: one whetted glint runs round the ally's rim, quick, and is gone.
 float wk=seg(t,TW,TW+.34);if(wk>0.&&wk<1.){float a0=-2.3+wk*TAU*1.05;float da=mod(an-a0+PI,TAU)-PI;
  float trailA=exp(-max(-da,0.)*3.)*step(da,0.)+exp(-da*da*900.);g_em+=vec3(1.,.7,.4)*exp(-pow((d-TR-.5)/1.9,2.))*trailA*1.6*sin(PI*wk);}
}
`, part: PHYS_PART + MOTE + `

void part(float id,out vec2 pos,out vec2 ax,out float hw,out float kind,out vec4 col,out vec4 prm){
 vec4 r=h4(id+1.),r2=h4(id+71.);prm=vec4(0.);kind=0.;pos=vec2(0.);ax=vec2(1.,0.);hw=0.;col=vec4(0.);
 // Sparks: spat at the hand while it is struck, and a few thrown off each landing.
 float tb,life;vec2 o,v;
 if(id<24.){tb=r.x*(TG+.2);life=.12+.15*r.y;float a=r.z*TAU;o=F+vec2(cos(a),sin(a))*3.;v=vec2(cos(a),sin(a))*(40.+70.*r.w)+D*30.;}
 else{int i=int(mod(id,3.));tb=ta(i)+r.x*.03;life=.12+.2*r.y;float a=angOf(i)+(r.z-.5)*2.2;o=landAt(i);v=vec2(cos(a),sin(a))*(50.+90.*r.w);}
 float age=t-tb;if(age<0.||age>life)return;float k=age/life;pos=o+v*age*(1.-.5*k);
 hw=.55+.4*r2.x;ax=v*.03*(1.-k)+normalize(v)*hw;col=vec4(mix(ec(),vec3(1.,.8,.5),.4)*1.4,1.-k*k);}
` }),
  judge: Object.freeze({ count: 30, common: COMMON + `

const float TW=.3,TS=.82,AMB=.41;
float h,wr;vec2 Bk;
void setup(){Nn=vec2(-D.y,D.x);fd=1.-smoothstep(TF,2.8,t);h=t-TS;wr=seg(t,TW,TW+.32);Bk=B+D*kb;}
vec3 gc(){return vec3(1.,.74,.36);}
void lights(out vec3 l1p,out vec3 l1c,out vec3 l2p,out vec3 l2c){
 float dsc=t<TS?1.:0.;l1p=vec3(Bk,40.+60.*(1.-seg(t,TW,TS)));l1c=gc()*(.5*wr*dsc+1.4*exp(-max(h,0.)*9.)*step(0.,h)+.22*seg(h,0.,.2))*fd;
 l2p=vec3(F,18.);l2c=gc()*.5*seg(t,0.,TW)*exp(-max(t-TS,0.)*4.);}
`, scene: LIB + `

void ground(vec2 q,float hgt,inout vec3 alb,inout vec3 gem,inout vec3 n,inout float wet){
 // Under the sigil the floor takes its light, and on the stamp a low ring of it runs out and goes.
 vec2 r=q-B;float d=length(r);if(h>0.){float er=nt(q*.018+seed).g;gem+=gc()*exp(-pow((d-TR-6.-60.*(1.-exp(-h*4.)))/(4.+h*14.),2.))*smoothstep(.3,.6,er)*.25*exp(-h*3.)*fd;}}
// The sigil at r, of radius R, turned by a, and how much of it has been written (an angle sweep).
float sigil(vec2 r,float R,float a,float wrt){vec2 w=(vec2(nt(r*.03+rt*.4).r,nt(r*.03+rt*.4+.5).g)-.5)*(1.5+3.*(1.-wrt));
 float v=hasTex5>.5?m5(0,r+w,R,a):smoothstep(.18,.08,abs(length(r)/R-.62))*step(.4,nt(vec2(atan(r.y,r.x)*2.,1.)).r);
 float an=mod(atan(r.y,r.x)-a+PI*.75,TAU)/TAU;return v*smoothstep(wrt*1.08-.02,wrt*1.08-.12,an);}
void body(vec2 p){
 // The line of sight: thin and cold, drawn out from the caster, and gone soon after the stamp.
 vec2 a0=F,b0=Bk-D*(TR+4.);float ds=sdSeg(p,a0,b0);float k=dot(p-a0,b0-a0)/dot(b0-a0,b0-a0);
 float los=seg(t,.08,TW+.12);float on=step(k,los)*(1.-seg(t,TS+.1,TS+.7));float br=nt(vec2(k*5.3-rt*.9,seed)).r*.65+nt(vec2(k*17.-rt*2.3,seed+.5)).g*.35;
 g_em+=gc()*smoothstep(1.,.2,ds)*on*smoothstep(.4,.62,br)*.3;
 vec2 rf=p-F;g_em+=gc()*exp(-dot(rf,rf)/14.)*seg(t,0.,TW)*exp(-max(t-TS,0.)*6.)*.8;
 // Over the target: written, turning, then drawn in and dropped on the token.
 vec2 r=p-Bk;float d=length(r);if(d>130.)return;
 float k2=seg(t,TW+.22,TS);k2=k2*k2*k2;float R=mix(92.,44.,k2);float a=seed+(1.-seg(t,TW,TS))*1.1+.05*seg(h,0.,2.);
 if(t<TS){float v=sigil(r,R,a,wr);g_em+=gc()*v*(.16+.6*k2);
  // A fainter echo behind, a beat late and a little turned, so the drop reads as motion.
  float R2=mix(92.,44.,seg(t-.05,TW+.22,TS)*seg(t-.05,TW+.22,TS)*seg(t-.05,TW+.22,TS));g_em+=gc()*sigil(r,R2,a+.12,wr)*.1*k2;}
 else{
  // Burned in: white-gold for an instant, then an ember brand that smoulders on the token.
  float v=sigil(r,44.,a,1.);float er=nt(p*.04+seed).r;float st=exp(-h*14.);
  smoke(vec3(.03,.012,.004),smoothstep(.12,.4,v)*.85*fd);
  vec3 c=mix(gc(),vec3(1.,.95,.85),st);float sm=.24+.06*sin(rt*2.3)*(.6+.4*er);
  g_em+=c*smoothstep(.1,.6,v)*(st*1.8+sm*seg(h,0.,.15))*fd;
  g_em+=gc()*exp(-d*d/1200.)*st*.5;}
}
`, part: PHYS_PART + MOTE + `

void part(float id,out vec2 pos,out vec2 ax,out float hw,out float kind,out vec4 col,out vec4 prm){
 vec4 r=h4(id+1.),r2=h4(id+71.);prm=vec4(0.);kind=0.;pos=vec2(0.);ax=vec2(1.,0.);hw=0.;col=vec4(0.);
 // Cinders thrown off the stamp, and later a few that lift off the brand.
 if(id<18.){vec2 vel;float an=r.z*TAU;vec2 dv=vec2(cos(an),sin(an));sparkP(r,r2,B+dv*14.,dv,1.,t-TS-r.x*.02,180.,pos,ax,hw,col);col.rgb*=vec3(1.,.8,.55);return;}
 float tb=TS+.4+r.x*1.6;float life=.6+.5*r.y;float an=r.z*TAU;vec2 o=B+vec2(cos(an),sin(an))*18.*sqrt(r.w);
 mote(o,vec2((r2.x-.5)*8.,-10.-12.*r2.y),t-tb,life,.8+.6*r2.z,gc()*.45*fd,pos,ax,hw,col);kind=4.;}
` }),
  mind: Object.freeze({ count: 0, common: COMMON + `

const float TG=.45,TH=.6,AMB=.41;
float g,h,GH;vec2 Bk;
void setup(){Nn=vec2(-D.y,D.x);fd=1.-smoothstep(TF,2.8,t);g=seg(t,0.,TG);h=t-TH;Bk=B+D*kb;GH=h>0.?(1.-exp(-h*40.))*exp(-h*3.2):0.;}
vec3 mc(){return vec3(.62,.62,.85);}
void lights(out vec3 l1p,out vec3 l1c,out vec3 l2p,out vec3 l2c){
 l1p=vec3(B,34.);l1c=mc()*(.45*exp(-max(h,0.)*12.)*step(0.,h))*fd;l2p=vec3(A,30.);l2c=mc()*.35*g*g*exp(-max(t-TH,0.)*8.);}
`, scene: LIB + `

vec2 ghostOff(){float x=max(h,0.);return vec2(sin(x*37.+seed),cos(x*29.+seed*1.3))*15.*GH;}
// A ring of bent air: pushes the floor out at radius R, uneven round its length.
vec2 ring(vec2 r,float R,float w,float amp){float d=length(r);float an=atan(r.y,r.x);float u=.55+.9*nt(vec2(an*1.2+seed,R*.01)).r;return r/(d+1e-3)*exp(-pow((d-R)/w,2.))*amp*u;}
// How hard the air is pushed at p. The page bent the floor by this; an overlay can't read the map, so it
// is drawn as a faint veil (body) beside the thin pale edges.
vec2 bend(vec2 p){vec2 o=vec2(0.);vec2 ra=p-A;
 // Drawn in to the caster's head, ring after ring.
 for(int i=0;i<3;i++){float k=fract(g*1.6+float(i)*.37);float R=TR+6.+70.*(1.-k);o+=ring(ra,R,6.,-3.5*k*(1.-k)*4.)*step(.05,g)*step(t,TG+.05);}
 // The spike: a thin band of bent air that crosses in an instant.
 float k=seg(t,TG,TH);if(k>0.&&k<1.){vec2 a0=A+D*(TR+2.),b0=Bk-D*(TR-4.);float x=dot(p-a0,D),y=dot(p-a0,Nn);float L=length(b0-a0);float hx=k*L;
  o+=Nn*sign(y)*exp(-y*y/16.)*smoothstep(hx-150.,hx,x)*step(x,hx)*step(0.,x)*5.;}
 if(h>0.){vec2 rb=p-Bk;o+=ring(rb,TR+150.*(1.-exp(-h*4.)),8.+h*20.,9.*exp(-h*4.));o+=ring(rb,TR+90.*(1.-exp(-max(h-.12,0.)*4.)),6.+h*14.,6.*exp(-max(h-.12,0.)*4.))*step(.12,h);
  // The daze: the air round the target keeps trembling, less and less.
  float dz=seg(h,.2,.5)*(1.-seg(t,1.9,2.6));o+=(vec2(nt(p*.03+vec2(rt*1.7,0.)).r,nt(p*.03+vec2(0.,rt*1.9)).g)-.5)*7.*dz*exp(-length(rb)*length(rb)/3000.);}
 return o;}
void ground(vec2 q,float hgt,inout vec3 alb,inout vec3 gem,inout vec3 n,inout float wet){}
void body(vec2 p){
 vec2 bw=bend(p);smoke(vec3(.5,.52,.66),sat(length(bw)*.045)*.4*fd);
 // The target's two pale doubles, drawn as broken outlines since the token itself can't be copied.
 if(GH>.01){vec2 go=ghostOff();float d1=length(p-Bk-go),d2=length(p-Bk-vec2(go.y,-go.x)*.8-go*.5);
  g_em+=mc()*(exp(-pow((d1-TR)/1.6,2.))*.5+exp(-pow((d2-TR)/1.6,2.))*.35)*GH;}
 // Only thin pale edges show the bent air: on the spike's path and on the first ring out of the target.
 float k=seg(t,TG,TH);vec2 a0=A+D*(TR+2.),b0=Bk-D*(TR-4.);float x=dot(p-a0,D),y=dot(p-a0,Nn);float hx=k*length(b0-a0);
 if(k>0.&&k<1.)g_em+=mc()*exp(-y*y/1.5)*smoothstep(hx-90.,hx,x)*step(x,hx)*step(0.,x)*.6;
 vec2 ra=p-A;float da=length(ra);g_em+=mc()*exp(-pow((da-TR-3.)/2.,2.))*g*g*step(t,TH)*.25;
 if(h>0.){vec2 rb=p-Bk;float d=length(rb);float an=atan(rb.y,rb.x);float R=TR+150.*(1.-exp(-h*4.));float br=nt(vec2(an*.35+seed,1.)).r*.7+nt(vec2(an*.9+seed,2.)).g*.3;
  g_em+=mc()*exp(-pow((d-R)/2.5,2.))*smoothstep(.35,.7,br)*.35*exp(-h*5.);
  g_em+=mc()*exp(-d*d/300.)*exp(-h*22.)*.35;
  // The daze, seen: a faint broken circlet of pale light turning slowly over the target.
  float dz=seg(h,.25,.6)*(1.-seg(t,2.,2.7));float a2=an-rt*.9;float bb=smoothstep(.55,.75,nt(vec2(a2*1.6,seed+2.)).g);
  g_em+=mc()*exp(-pow((d-TR-7.)/1.4,2.))*bb*dz*.4;}
}
`, part: PHYS_PART + MOTE + `
// Nothing is drawn as a sprite: the air does it all.
void part(float id,out vec2 pos,out vec2 ax,out float hw,out float kind,out vec4 col,out vec4 prm){pos=vec2(0.);ax=vec2(1.,0.);hw=0.;kind=0.;col=vec4(0.);prm=vec4(0.);}
` }),
});

/**
 * The tail every look shares: the blow tail's decal and token masks, with
 * the floor's own light kept (the blows have none) and the same alpha rule.
 * Ar is the caster's real centre, which the floor marks stay off.
 */
export const LEVEL1_TAIL = `
uniform vec2 Ar;
const float FLOOR_LIT=.62;
void main(){vec2 p=(vec2(uv.x,1.-uv.y)*res-uOrg)/uPx-shk;setup();
 vec3 a0=vec3(0.),a1=vec3(1.),gem=vec3(0.),g1=vec3(0.),n=vec3(0.,0.,1.);float wet=0.;
 ground(p,0.,a0,gem,n,wet);ground(p,0.,a1,g1,n,wet);
 dM=clamp(a1-a0,0.,1.);dC=max(a0,0.)*FLOOR_LIT;
 float under=smoothstep(rA*.8,rA*.97,length(p-Ar))*smoothstep(rB*.8,rB*.97,length(p-B))*fd;
 vec3 l1p,l1c,l2p,l2c;lights(l1p,l1c,l2p,l2c);vec2 m1=p-l1p.xy,m2=p-l2p.xy;
 vec3 pool=(l1c*exp(-dot(m1,m1)/(l1p.z*l1p.z*2.5))+l2c*exp(-dot(m2,m2)/(l2p.z*l2p.z*2.5)))*POOL;
 body(p);
 float keep=mix(1.,dot(dM,vec3(.3,.55,.15)),under);
 vec3 col=(dC+gem)*under*(1.-g_sm.a)+pool*(1.-g_sm.a*.7)+g_sm.rgb+g_em;
 float a=max(1.-keep*(1.-g_sm.a),clamp(max(col.r,max(col.g,col.b)),0.,1.));
 o=vec4(col,min(a,1.));}`;
