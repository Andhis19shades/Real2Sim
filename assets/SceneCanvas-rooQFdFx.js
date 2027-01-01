import{a as e,i as g,r as t,s as n}from"./showcase-DsawUCbg.js";import{t as i}from"./three.module-DPkZ5boZ.js";import{A as a,An as o,Bt as s,C as c,Cr as l,Er as u,F as d,Gn as f,H as p,Ht as m,I as h,It as r,J as _,Jn as v,Lt as y,Mn as b,Or as x,Pn as S,Rn as C,Rt as w,St as T,Tr as ee,U,W as te,Xn as ne,Xt as re,Y as ie,Zn as ae,_t as D,bt as O,c as k,ct as A,d as oe,kt as j,lr,lt,m as le,mr as M,o as ue,ot,p as N,q as et,qn as tt,s as P,tr,ur,ut,w as at,wr as F,xt as I,zt as de}from"./three.core-_muYfEGz.js";var L=n(e(),1),st=class e extends I{constructor(t,n={}){super(t),this.isReflector=!0,this.type=`Reflector`,this.forceUpdate=!1,this._reflectionCameras=new WeakMap;let r=this,i=n.color===void 0?new N(8355711):new N(n.color),a=n.textureWidth||512,o=n.textureHeight||512,s=n.clipBias||0,c=n.shader||e.ReflectorShader,l=n.multisample===void 0?4:n.multisample,u=new de,d=new F,f=new F,p=new F,m=new O,h=new F(0,0,-1),g=new ee,_=new F,y=new F,b=new ee,S=new O,C=new x(a,o,{samples:l,type:U}),w=new v({name:c.name===void 0?`unspecified`:c.name,uniforms:M.clone(c.uniforms),fragmentShader:c.fragmentShader,vertexShader:c.vertexShader});w.uniforms.tDiffuse.value=C.texture,w.uniforms.color.value=i,w.uniforms.textureMatrix.value=S,this.material=w,this.onBeforeRender=function(e,t,n){let i=this.getReflectionCamera(n);if(f.setFromMatrixPosition(r.matrixWorld),p.setFromMatrixPosition(n.matrixWorld),m.extractRotation(r.matrixWorld),d.set(0,0,1),d.applyMatrix4(m),_.subVectors(f,p),_.dot(d)>0&&this.forceUpdate===!1)return;_.reflect(d).negate(),_.add(f),m.extractRotation(n.matrixWorld),h.set(0,0,-1),h.applyMatrix4(m),h.add(p),y.subVectors(f,h),y.reflect(d).negate(),y.add(f),i.position.copy(_),i.up.set(0,1,0),i.up.applyMatrix4(m),i.up.reflect(d),i.lookAt(y),i.far=n.far,i.updateMatrixWorld(),i.projectionMatrix.copy(n.projectionMatrix),i.projectionMatrix.elements[8]*=-1,i.projectionMatrix.elements[12]*=-1,S.set(.5,0,0,.5,0,.5,0,.5,0,0,.5,.5,0,0,0,1),S.multiply(i.projectionMatrix),S.multiply(i.matrixWorldInverse),S.multiply(r.matrixWorld),u.setFromNormalAndCoplanarPoint(d,f),u.applyMatrix4(i.matrixWorldInverse),g.set(u.normal.x,u.normal.y,u.normal.z,u.constant);let a=i.projectionMatrix;i.isOrthographicCamera?(b.x=(Math.sign(g.x)+a.elements[8])/a.elements[0],b.y=(Math.sign(g.y)+a.elements[9])/a.elements[5],b.z=-n.far,b.w=1):(b.x=(Math.sign(g.x)+a.elements[8])/a.elements[0],b.y=(Math.sign(g.y)+a.elements[9])/a.elements[5],b.z=-1,b.w=(1+a.elements[10])/a.elements[14]),g.multiplyScalar(2/g.dot(b)),a.elements[2]=g.x,a.elements[6]=g.y,i.isOrthographicCamera?(a.elements[10]=g.z-s,a.elements[14]=g.w-1):(a.elements[10]=g.z+1-s,a.elements[14]=g.w),r.visible=!1;let o=e.getRenderTarget(),c=e.xr.enabled,l=e.shadowMap.autoUpdate;e.xr.enabled=!1,e.shadowMap.autoUpdate=!1,e.setRenderTarget(C),e.state.buffers.depth.setMask(!0),e.autoClear===!1&&e.clear(),e.render(t,i),e.xr.enabled=c,e.shadowMap.autoUpdate=l,e.setRenderTarget(o);let v=n.viewport;v!==void 0&&e.state.viewport(v),r.visible=!0,this.forceUpdate=!1},this.getRenderTarget=function(){return C},this.dispose=()=>{super.dispose(),C.dispose(),r.material.dispose()},this.getReflectionCamera=function(e){let t=this._reflectionCameras.get(e);return t===void 0&&(t=e.clone(),this._reflectionCameras.set(e,t)),t}}};st.ReflectorShader={name:`ReflectorShader`,uniforms:{color:{value:null},tDiffuse:{value:null},textureMatrix:{value:null}},vertexShader:`
		uniform mat4 textureMatrix;
		varying vec4 vUv;

		#include <common>
		#include <logdepthbuf_pars_vertex>

		void main() {

			vUv = textureMatrix * vec4( position, 1.0 );

			gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );

			#include <logdepthbuf_vertex>

		}`,fragmentShader:`
		uniform vec3 color;
		uniform sampler2D tDiffuse;
		varying vec4 vUv;

		#include <logdepthbuf_pars_fragment>

		float blendOverlay( float base, float blend ) {

			return( base < 0.5 ? ( 2.0 * base * blend ) : ( 1.0 - 2.0 * ( 1.0 - base ) * ( 1.0 - blend ) ) );

		}

		vec3 blendOverlay( vec3 base, vec3 blend ) {

			return vec3( blendOverlay( base.r, blend.r ), blendOverlay( base.g, blend.g ), blendOverlay( base.b, blend.b ) );

		}

		void main() {

			#include <logdepthbuf_fragment>

			vec4 base = texture2DProj( tDiffuse, vUv );
			gl_FragColor = vec4( blendOverlay( base.rgb, color ), 1.0 );

			#include <tonemapping_fragment>
			#include <colorspace_fragment>

		}`};var R={name:`CopyShader`,uniforms:{tDiffuse:{value:null},opacity:{value:1}},vertexShader:`

		varying vec2 vUv;

		void main() {

			vUv = uv;
			gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );

		}`,fragmentShader:`

		uniform float opacity;

		uniform sampler2D tDiffuse;

		varying vec2 vUv;

		void main() {

			vec4 texel = texture2D( tDiffuse, vUv );
			gl_FragColor = opacity * texel;


		}`},z=class{constructor(){this.isPass=!0,this.enabled=!0,this.needsSwap=!0,this.clear=!1,this.renderToScreen=!1}setSize(){}render(){console.error(`THREE.Pass: .render() must be implemented in derived pass.`)}dispose(){}},ct=new r(-1,1,1,-1,0,1),ce=new class extends k{constructor(){super(),this.setAttribute(`position`,new d([-1,3,0,-1,-1,0,3,-1,0],3)),this.setAttribute(`uv`,new d([0,2,0,0,2,0],2))}},it=class{constructor(e){this._mesh=new I(ce,e)}dispose(){this._mesh.geometry.dispose()}render(e){e.render(this._mesh,ct)}get material(){return this._mesh.material}set material(e){this._mesh.material=e}},dt=class extends z{constructor(e,t=`tDiffuse`){super(),this.textureID=t,this.uniforms=null,this.material=null,e instanceof v?(this.uniforms=e.uniforms,this.material=e):e&&(this.uniforms=M.clone(e.uniforms),this.material=new v({name:e.name===void 0?`unspecified`:e.name,defines:Object.assign({},e.defines),uniforms:this.uniforms,vertexShader:e.vertexShader,fragmentShader:e.fragmentShader})),this._fsQuad=new it(this.material)}render(e,t,n){this.uniforms[this.textureID]&&(this.uniforms[this.textureID].value=n.texture),this._fsQuad.material=this.material,this.renderToScreen?e.setRenderTarget(null):(e.setRenderTarget(t),this.clear&&e.clear(e.autoClearColor,e.autoClearDepth,e.autoClearStencil)),this._fsQuad.render(e)}dispose(){this.material.dispose(),this._fsQuad.dispose()}},en=class extends z{constructor(e,t){super(),this.scene=e,this.camera=t,this.clear=!0,this.needsSwap=!1,this.inverse=!1}render(e,t,n){let r=e.getContext(),i=e.state,a,o;i.buffers.color.setMask(!1),i.buffers.depth.setMask(!1),i.buffers.color.setLocked(!0),i.buffers.depth.setLocked(!0),this.inverse?(a=0,o=1):(a=1,o=0),i.buffers.stencil.setTest(!0),i.buffers.stencil.setOp(r.REPLACE,r.REPLACE,r.REPLACE),i.buffers.stencil.setFunc(r.ALWAYS,a,0xffffffff),i.buffers.stencil.setClear(o),i.buffers.stencil.setLocked(!0),e.setRenderTarget(n),this.clear&&e.clear(),e.render(this.scene,this.camera),e.setRenderTarget(t),this.clear&&e.clear(),e.render(this.scene,this.camera),i.buffers.color.setLocked(!1),i.buffers.depth.setLocked(!1),i.buffers.color.setMask(!0),i.buffers.depth.setMask(!0),i.buffers.stencil.setLocked(!1),i.buffers.stencil.setFunc(r.EQUAL,1,0xffffffff),i.buffers.stencil.setOp(r.KEEP,r.KEEP,r.KEEP),i.buffers.stencil.setLocked(!0)}},tn=class extends z{constructor(){super(),this.needsSwap=!1}render(e){e.state.buffers.stencil.setLocked(!1),e.state.buffers.stencil.setTest(!1)}},nn=class{constructor(e,t){if(this.renderer=e,this._pixelRatio=e.getPixelRatio(),t===void 0){let n=e.getSize(new l);this._width=n.width,this._height=n.height,t=new x(this._width*this._pixelRatio,this._height*this._pixelRatio,{type:U}),t.texture.name=`EffectComposer.rt1`}else this._width=t.width,this._height=t.height;this.renderTarget1=t,this.renderTarget2=t.clone(),this.renderTarget2.texture.name=`EffectComposer.rt2`,this.writeBuffer=this.renderTarget1,this.readBuffer=this.renderTarget2,this.renderToScreen=!0,this.passes=[],this.copyPass=new dt(R),this.copyPass.material.blending=0,this.timer=new lr}swapBuffers(){let e=this.readBuffer;this.readBuffer=this.writeBuffer,this.writeBuffer=e}addPass(e){this.passes.push(e),e.setSize(this._width*this._pixelRatio,this._height*this._pixelRatio)}insertPass(e,t){this.passes.splice(t,0,e),e.setSize(this._width*this._pixelRatio,this._height*this._pixelRatio)}removePass(e){let t=this.passes.indexOf(e);t!==-1&&this.passes.splice(t,1)}isLastEnabledPass(e){for(let t=e+1;t<this.passes.length;t++)if(this.passes[t].enabled)return!1;return!0}render(e){this.timer.update(),e===void 0&&(e=this.timer.getDelta());let t=this.renderer.getRenderTarget(),n=!1;for(let t=0,r=this.passes.length;t<r;t++){let r=this.passes[t];if(r.enabled!==!1){if(r.renderToScreen=this.renderToScreen&&this.isLastEnabledPass(t),r.render(this.renderer,this.writeBuffer,this.readBuffer,e,n),r.needsSwap){if(n){let t=this.renderer.getContext(),n=this.renderer.state.buffers.stencil;n.setFunc(t.NOTEQUAL,1,0xffffffff),this.copyPass.render(this.renderer,this.writeBuffer,this.readBuffer,e),n.setFunc(t.EQUAL,1,0xffffffff)}this.swapBuffers()}en!==void 0&&(r instanceof en?n=!0:r instanceof tn&&(n=!1))}}this.renderer.setRenderTarget(t)}reset(e){if(e===void 0){let t=this.renderer.getSize(new l);this._pixelRatio=this.renderer.getPixelRatio(),this._width=t.width,this._height=t.height,(e=this.renderTarget1.clone()).setSize(this._width*this._pixelRatio,this._height*this._pixelRatio)}this.renderTarget1.dispose(),this.renderTarget2.dispose(),this.renderTarget1=e,this.renderTarget2=e.clone(),this.writeBuffer=this.renderTarget1,this.readBuffer=this.renderTarget2}setSize(e,t){this._width=e,this._height=t;let n=this._width*this._pixelRatio,r=this._height*this._pixelRatio;this.renderTarget1.setSize(n,r),this.renderTarget2.setSize(n,r);for(let e=0;e<this.passes.length;e++)this.passes[e].setSize(n,r)}setPixelRatio(e){this._pixelRatio=e,this.setSize(this._width,this._height)}dispose(){this.renderTarget1.dispose(),this.renderTarget2.dispose(),this.copyPass.dispose()}},rn=class extends z{constructor(e,t,n=null,r=null,i=null){super(),this.scene=e,this.camera=t,this.overrideMaterial=n,this.clearColor=r,this.clearAlpha=i,this.clear=!0,this.clearDepth=!1,this.needsSwap=!1,this.isRenderPass=!0,this._oldClearColor=new N}render(e,t,n){let r=e.autoClear,i,a;e.autoClear=!1,this.overrideMaterial!==null&&(a=this.scene.overrideMaterial,this.scene.overrideMaterial=this.overrideMaterial),this.clearColor!==null&&(e.getClearColor(this._oldClearColor),e.setClearColor(this.clearColor,e.getClearAlpha())),this.clearAlpha!==null&&(i=e.getClearAlpha(),e.setClearAlpha(this.clearAlpha)),this.clearDepth==1&&e.clearDepth(),e.setRenderTarget(this.renderToScreen?null:n),this.clear===!0&&e.clear(e.autoClearColor,e.autoClearDepth,e.autoClearStencil),e.render(this.scene,this.camera),this.clearColor!==null&&e.setClearColor(this._oldClearColor),this.clearAlpha!==null&&e.setClearAlpha(i),this.overrideMaterial!==null&&(this.scene.overrideMaterial=a),e.autoClear=r}},an={name:`LuminosityHighPassShader`,uniforms:{tDiffuse:{value:null},luminosityThreshold:{value:1},smoothWidth:{value:1},defaultColor:{value:new N(0)},defaultOpacity:{value:0}},vertexShader:`

		varying vec2 vUv;

		void main() {

			vUv = uv;

			gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );

		}`,fragmentShader:`

		uniform sampler2D tDiffuse;
		uniform vec3 defaultColor;
		uniform float defaultOpacity;
		uniform float luminosityThreshold;
		uniform float smoothWidth;

		varying vec2 vUv;

		void main() {

			vec4 texel = clamp( texture2D( tDiffuse, vUv ), 0.0, 65504.0 ); // clamp to the half float range to prevent NaN, negative and infinite values from propagating

			float v = luminance( texel.xyz );

			vec4 outputColor = vec4( defaultColor.rgb, defaultOpacity );

			float alpha = smoothstep( luminosityThreshold, luminosityThreshold + smoothWidth, v );

			gl_FragColor = mix( outputColor, texel, alpha );

		}`},on=class e extends z{constructor(e,t=1,n,r){super(),this.strength=t,this.radius=n,this.threshold=r,this.resolution=e===void 0?new l(256,256):new l(e.x,e.y),this.clearColor=new N(0,0,0),this.needsSwap=!1,this.renderTargetsHorizontal=[],this.renderTargetsVertical=[],this.nMips=5;let i=Math.round(this.resolution.x/2),a=Math.round(this.resolution.y/2);this.renderTargetBright=new x(i,a,{type:U,depthBuffer:!1}),this.renderTargetBright.texture.name=`UnrealBloomPass.bright`,this.renderTargetBright.texture.generateMipmaps=!1;for(let e=0;e<this.nMips;e++){let t=new x(i,a,{type:U,depthBuffer:!1});t.texture.name=`UnrealBloomPass.h`+e,t.texture.generateMipmaps=!1,this.renderTargetsHorizontal.push(t);let n=new x(i,a,{type:U,depthBuffer:!1});n.texture.name=`UnrealBloomPass.v`+e,n.texture.generateMipmaps=!1,this.renderTargetsVertical.push(n),i=Math.round(i/2),a=Math.round(a/2)}let o=an;this.highPassUniforms=M.clone(o.uniforms),this.highPassUniforms.luminosityThreshold.value=r,this.highPassUniforms.smoothWidth.value=.01,this.materialHighPassFilter=new v({uniforms:this.highPassUniforms,vertexShader:o.vertexShader,fragmentShader:o.fragmentShader}),this.separableBlurMaterials=[];let s=[6,10,14,18,22];i=Math.round(this.resolution.x/2),a=Math.round(this.resolution.y/2);for(let e=0;e<this.nMips;e++)this.separableBlurMaterials.push(this._getSeparableBlurMaterial(s[e])),this.separableBlurMaterials[e].uniforms.invSize.value=new l(1/i,1/a),i=Math.round(i/2),a=Math.round(a/2);this.compositeMaterial=this._getCompositeMaterial(this.nMips),this.compositeMaterial.uniforms.blurTexture1.value=this.renderTargetsVertical[0].texture,this.compositeMaterial.uniforms.blurTexture2.value=this.renderTargetsVertical[1].texture,this.compositeMaterial.uniforms.blurTexture3.value=this.renderTargetsVertical[2].texture,this.compositeMaterial.uniforms.blurTexture4.value=this.renderTargetsVertical[3].texture,this.compositeMaterial.uniforms.blurTexture5.value=this.renderTargetsVertical[4].texture,this.compositeMaterial.uniforms.bloomStrength.value=t,this.compositeMaterial.uniforms.bloomRadius.value=.1;let c=[1,.8,.6,.4,.2];this.compositeMaterial.uniforms.bloomFactors.value=c,this.bloomTintColors=[new F(1,1,1),new F(1,1,1),new F(1,1,1),new F(1,1,1),new F(1,1,1)],this.compositeMaterial.uniforms.bloomTintColors.value=this.bloomTintColors,this.copyUniforms=M.clone(R.uniforms),this.blendMaterial=new v({uniforms:this.copyUniforms,vertexShader:R.vertexShader,fragmentShader:R.fragmentShader,premultipliedAlpha:!0,blending:2,depthTest:!1,depthWrite:!1,transparent:!0}),this._oldClearColor=new N,this._oldClearAlpha=1,this._basic=new T,this._fsQuad=new it(null)}dispose(){for(let e=0;e<this.renderTargetsHorizontal.length;e++)this.renderTargetsHorizontal[e].dispose();for(let e=0;e<this.renderTargetsVertical.length;e++)this.renderTargetsVertical[e].dispose();this.renderTargetBright.dispose();for(let e=0;e<this.separableBlurMaterials.length;e++)this.separableBlurMaterials[e].dispose();this.materialHighPassFilter.dispose(),this.compositeMaterial.dispose(),this.blendMaterial.dispose(),this._basic.dispose(),this._fsQuad.dispose()}setSize(e,t){let n=Math.round(e/2),r=Math.round(t/2);this.renderTargetBright.setSize(n,r);for(let e=0;e<this.nMips;e++)this.renderTargetsHorizontal[e].setSize(n,r),this.renderTargetsVertical[e].setSize(n,r),this.separableBlurMaterials[e].uniforms.invSize.value=new l(1/n,1/r),n=Math.round(n/2),r=Math.round(r/2)}render(t,n,r,i,a){t.getClearColor(this._oldClearColor),this._oldClearAlpha=t.getClearAlpha();let o=t.autoClear;t.autoClear=!1,t.setClearColor(this.clearColor,0),a&&t.state.buffers.stencil.setTest(!1),this.renderToScreen&&(this._fsQuad.material=this._basic,this._basic.map=r.texture,t.setRenderTarget(null),t.clear(),this._fsQuad.render(t)),this.highPassUniforms.tDiffuse.value=r.texture,this.highPassUniforms.luminosityThreshold.value=this.threshold,this._fsQuad.material=this.materialHighPassFilter,t.setRenderTarget(this.renderTargetBright),t.clear(),this._fsQuad.render(t);let s=this.renderTargetBright;for(let n=0;n<this.nMips;n++)this._fsQuad.material=this.separableBlurMaterials[n],this.separableBlurMaterials[n].uniforms.colorTexture.value=s.texture,this.separableBlurMaterials[n].uniforms.direction.value=e.BlurDirectionX,t.setRenderTarget(this.renderTargetsHorizontal[n]),t.clear(),this._fsQuad.render(t),this.separableBlurMaterials[n].uniforms.colorTexture.value=this.renderTargetsHorizontal[n].texture,this.separableBlurMaterials[n].uniforms.direction.value=e.BlurDirectionY,t.setRenderTarget(this.renderTargetsVertical[n]),t.clear(),this._fsQuad.render(t),s=this.renderTargetsVertical[n];this._fsQuad.material=this.compositeMaterial,this.compositeMaterial.uniforms.bloomStrength.value=this.strength,this.compositeMaterial.uniforms.bloomRadius.value=this.radius,this.compositeMaterial.uniforms.bloomTintColors.value=this.bloomTintColors,t.setRenderTarget(this.renderTargetsHorizontal[0]),t.clear(),this._fsQuad.render(t),this._fsQuad.material=this.blendMaterial,this.copyUniforms.tDiffuse.value=this.renderTargetsHorizontal[0].texture,a&&t.state.buffers.stencil.setTest(!0),this.renderToScreen?t.setRenderTarget(null):t.setRenderTarget(r),this._fsQuad.render(t),t.setClearColor(this._oldClearColor,this._oldClearAlpha),t.autoClear=o}_getSeparableBlurMaterial(e){let t=[],n=e/3;for(let r=0;r<e;r++)t.push(.39894*Math.exp(-.5*r*r/(n*n))/n);let r=[],i=[];for(let n=1;n<e;n+=2){let a=t[n],o=n+1<e?t[n+1]:0,s=a+o;r.push((n*a+(n+1)*o)/s),i.push(s)}return new v({defines:{KERNEL_PAIRS:r.length},uniforms:{colorTexture:{value:null},invSize:{value:new l(.5,.5)},direction:{value:new l(.5,.5)},centerWeight:{value:t[0]},gaussianOffsets:{value:r},gaussianWeights:{value:i}},vertexShader:`

				varying vec2 vUv;

				void main() {

					vUv = uv;
					gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );

				}`,fragmentShader:`

				#include <common>

				varying vec2 vUv;

				uniform sampler2D colorTexture;
				uniform vec2 invSize;
				uniform vec2 direction;
				uniform float centerWeight;
				uniform float gaussianOffsets[KERNEL_PAIRS];
				uniform float gaussianWeights[KERNEL_PAIRS];

				void main() {

					vec3 diffuseSum = texture2D( colorTexture, vUv ).rgb * centerWeight;

					for ( int i = 0; i < KERNEL_PAIRS; i ++ ) {

						vec2 uvOffset = direction * invSize * gaussianOffsets[ i ];
						vec3 sample1 = texture2D( colorTexture, vUv + uvOffset ).rgb;
						vec3 sample2 = texture2D( colorTexture, vUv - uvOffset ).rgb;
						diffuseSum += ( sample1 + sample2 ) * gaussianWeights[ i ];

					}

					gl_FragColor = vec4( diffuseSum, 1.0 );

				}`})}_getCompositeMaterial(e){return new v({defines:{NUM_MIPS:e},uniforms:{blurTexture1:{value:null},blurTexture2:{value:null},blurTexture3:{value:null},blurTexture4:{value:null},blurTexture5:{value:null},bloomStrength:{value:1},bloomFactors:{value:null},bloomTintColors:{value:null},bloomRadius:{value:0}},vertexShader:`

				varying vec2 vUv;

				void main() {

					vUv = uv;
					gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );

				}`,fragmentShader:`

				varying vec2 vUv;

				uniform sampler2D blurTexture1;
				uniform sampler2D blurTexture2;
				uniform sampler2D blurTexture3;
				uniform sampler2D blurTexture4;
				uniform sampler2D blurTexture5;
				uniform float bloomStrength;
				uniform float bloomRadius;
				uniform float bloomFactors[NUM_MIPS];
				uniform vec3 bloomTintColors[NUM_MIPS];

				float lerpBloomFactor( const in float factor ) {

					float mirrorFactor = 1.2 - factor;
					return mix( factor, mirrorFactor, bloomRadius );

				}

				void main() {

					// 3.0 for backwards compatibility with previous alpha-based intensity
					vec3 bloom = 3.0 * bloomStrength * (
						lerpBloomFactor( bloomFactors[ 0 ] ) * bloomTintColors[ 0 ] * texture2D( blurTexture1, vUv ).rgb +
						lerpBloomFactor( bloomFactors[ 1 ] ) * bloomTintColors[ 1 ] * texture2D( blurTexture2, vUv ).rgb +
						lerpBloomFactor( bloomFactors[ 2 ] ) * bloomTintColors[ 2 ] * texture2D( blurTexture3, vUv ).rgb +
						lerpBloomFactor( bloomFactors[ 3 ] ) * bloomTintColors[ 3 ] * texture2D( blurTexture4, vUv ).rgb +
						lerpBloomFactor( bloomFactors[ 4 ] ) * bloomTintColors[ 4 ] * texture2D( blurTexture5, vUv ).rgb
					);

					float bloomAlpha = max( bloom.r, max( bloom.g, bloom.b ) );
					gl_FragColor = vec4( bloom, bloomAlpha );

				}`})}};on.BlurDirectionX=new l(1,0),on.BlurDirectionY=new l(0,1);var B={name:`OutputShader`,uniforms:{tDiffuse:{value:null},toneMappingExposure:{value:1}},vertexShader:`
		precision highp float;

		uniform mat4 modelViewMatrix;
		uniform mat4 projectionMatrix;

		attribute vec3 position;
		attribute vec2 uv;

		varying vec2 vUv;

		void main() {

			vUv = uv;
			gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );

		}`,fragmentShader:`

		precision highp float;

		uniform sampler2D tDiffuse;

		#include <tonemapping_pars_fragment>
		#include <colorspace_pars_fragment>

		varying vec2 vUv;

		void main() {

			gl_FragColor = texture2D( tDiffuse, vUv );

			// tone mapping

			#ifdef LINEAR_TONE_MAPPING

				gl_FragColor.rgb = LinearToneMapping( gl_FragColor.rgb );

			#elif defined( REINHARD_TONE_MAPPING )

				gl_FragColor.rgb = ReinhardToneMapping( gl_FragColor.rgb );

			#elif defined( CINEON_TONE_MAPPING )

				gl_FragColor.rgb = CineonToneMapping( gl_FragColor.rgb );

			#elif defined( ACES_FILMIC_TONE_MAPPING )

				gl_FragColor.rgb = ACESFilmicToneMapping( gl_FragColor.rgb );

			#elif defined( AGX_TONE_MAPPING )

				gl_FragColor.rgb = AgXToneMapping( gl_FragColor.rgb );

			#elif defined( NEUTRAL_TONE_MAPPING )

				gl_FragColor.rgb = NeutralToneMapping( gl_FragColor.rgb );

			#elif defined( CUSTOM_TONE_MAPPING )

				gl_FragColor.rgb = CustomToneMapping( gl_FragColor.rgb );

			#endif

			// color space

			#ifdef SRGB_TRANSFER

				gl_FragColor = sRGBTransferOETF( gl_FragColor );

			#endif

		}`},sn=class extends z{constructor(){super(),this.isOutputPass=!0,this.uniforms=M.clone(B.uniforms),this.material=new o({name:B.name,uniforms:this.uniforms,vertexShader:B.vertexShader,fragmentShader:B.fragmentShader}),this._fsQuad=new it(this.material),this._outputColorSpace=null,this._toneMapping=null}render(e,t,n){this.uniforms.tDiffuse.value=n.texture,this.uniforms.toneMappingExposure.value=e.toneMappingExposure,(this._outputColorSpace!==e.outputColorSpace||this._toneMapping!==e.toneMapping)&&(this._outputColorSpace=e.outputColorSpace,this._toneMapping=e.toneMapping,this.material.defines={},le.getTransfer(this._outputColorSpace)===`srgb`&&(this.material.defines.SRGB_TRANSFER=``),this._toneMapping===1?this.material.defines.LINEAR_TONE_MAPPING=``:this._toneMapping===2?this.material.defines.REINHARD_TONE_MAPPING=``:this._toneMapping===3?this.material.defines.CINEON_TONE_MAPPING=``:this._toneMapping===4?this.material.defines.ACES_FILMIC_TONE_MAPPING=``:this._toneMapping===6?this.material.defines.AGX_TONE_MAPPING=``:this._toneMapping===7?this.material.defines.NEUTRAL_TONE_MAPPING=``:this._toneMapping===5&&(this.material.defines.CUSTOM_TONE_MAPPING=``),this.material.needsUpdate=!0),this.renderToScreen===!0?e.setRenderTarget(null):(e.setRenderTarget(t),this.clear&&e.clear(e.autoClearColor,e.autoClearDepth,e.autoClearStencil)),this._fsQuad.render(e)}dispose(){this.material.dispose(),this._fsQuad.dispose()}};function cn(e,t=!1){let n=e[0].index!==null,r=new Set(Object.keys(e[0].attributes)),i=new Set(Object.keys(e[0].morphAttributes)),a={},o={},s=e[0].morphTargetsRelative,c=new k;c.morphTargetsRelative=s;let l=0;for(let u=0;u<e.length;++u){let d=e[u],f=0,p=0;if(n!==(d.index!==null))return console.error(`THREE.BufferGeometryUtils: .mergeGeometries() failed with geometry at index `+u+`. All geometries must have compatible attributes; make sure index attribute exists among all geometries, or in none of them.`),null;for(let e in d.attributes){if(!r.has(e))return console.error(`THREE.BufferGeometryUtils: .mergeGeometries() failed with geometry at index `+u+`. All geometries must have compatible attributes; make sure "`+e+`" attribute exists among all geometries, or in none of them.`),null;a[e]===void 0&&(a[e]=[]),a[e].push(d.attributes[e]),f++}if(f!==r.size)return console.error(`THREE.BufferGeometryUtils: .mergeGeometries() failed with geometry at index `+u+`. Make sure all geometries have the same number of attributes.`),null;if(s!==d.morphTargetsRelative)return console.error(`THREE.BufferGeometryUtils: .mergeGeometries() failed with geometry at index `+u+`. .morphTargetsRelative must be consistent throughout all geometries.`),null;for(let t in d.morphAttributes){if(!i.has(t))return console.error(`THREE.BufferGeometryUtils: .mergeGeometries() failed with geometry at index `+u+`.  .morphAttributes must be consistent throughout all geometries.`),null;if(d.morphAttributes[t].length!==e[0].morphAttributes[t].length)return console.error(`THREE.BufferGeometryUtils: .mergeGeometries() failed with geometry at index `+u+`. All geometries must have the same number of morph targets for the "`+t+`" morph attribute.`),null;o[t]===void 0&&(o[t]=[]),o[t].push(d.morphAttributes[t]),p++}if(p!==i.size)return console.error(`THREE.BufferGeometryUtils: .mergeGeometries() failed with geometry at index `+u+`. Make sure all geometries have the same number of morph attributes.`),null;if(t){let e;if(n)e=d.index.count;else if(d.attributes.position!==void 0)e=d.attributes.position.count;else return console.error(`THREE.BufferGeometryUtils: .mergeGeometries() failed with geometry at index `+u+`. The geometry must have either an index or a position attribute`),null;c.addGroup(l,e,u),l+=e}}if(n){let t=0,n=[];for(let r=0;r<e.length;++r){let i=e[r].index;for(let e=0;e<i.count;++e)n.push(i.getX(e)+t);t+=e[r].attributes.position.count}c.setIndex(n)}for(let e in a){let t=ln(a[e]);if(!t)return console.error(`THREE.BufferGeometryUtils: .mergeGeometries() failed while trying to merge the `+e+` attribute.`),null;c.setAttribute(e,t)}for(let e in o){let t=o[e][0].length;if(t!==0){c.morphAttributes=c.morphAttributes||{},c.morphAttributes[e]=[];for(let n=0;n<t;++n){let t=[];for(let r=0;r<o[e].length;++r)t.push(o[e][r][n]);let r=ln(t);if(!r)return console.error(`THREE.BufferGeometryUtils: .mergeGeometries() failed while trying to merge the `+e+` morphAttribute.`),null;c.morphAttributes[e].push(r)}}}return c}function ln(e){let t,n,r,i=-1,a=0;for(let o=0;o<e.length;++o){let s=e[o];if(t===void 0&&(t=s.array.constructor),t!==s.array.constructor)return console.error(`THREE.BufferGeometryUtils: .mergeAttributes() failed. BufferAttribute.array must be of consistent array types across matching attributes.`),null;if(n===void 0&&(n=s.itemSize),n!==s.itemSize)return console.error(`THREE.BufferGeometryUtils: .mergeAttributes() failed. BufferAttribute.itemSize must be consistent across matching attributes.`),null;if(r===void 0&&(r=s.normalized),r!==s.normalized)return console.error(`THREE.BufferGeometryUtils: .mergeAttributes() failed. BufferAttribute.normalized must be consistent across matching attributes.`),null;let c=s.isInterleavedBufferAttribute?h:s.gpuType;if(i===-1&&(i=c),i!==c)return console.error(`THREE.BufferGeometryUtils: .mergeAttributes() failed. BufferAttribute.gpuType must be consistent across matching attributes.`),null;a+=s.count*n}let o=new t(a),s=new P(o,n,r),c=0;for(let t=0;t<e.length;++t){let r=e[t];if(r.isInterleavedBufferAttribute){let e=c/n;for(let t=0,i=r.count;t<i;t++)for(let i=0;i<n;i++){let n=r.getComponent(t,i);s.setComponent(t+e,i,n)}}else o.set(r.array,c);c+=r.count*n}return i!==void 0&&(s.gpuType=i),s}new Int32Array(new Float64Array(1).buffer);var V=new ur,H=new F,un=new l,dn=new l,er=new l,nt=class{constructor(e){this.geometry=e.geometry,this.randomFunction=Math.random,this.indexAttribute=this.geometry.index,this.positionAttribute=this.geometry.getAttribute(`position`),this.normalAttribute=this.geometry.getAttribute(`normal`),this.colorAttribute=this.geometry.getAttribute(`color`),this.uvAttribute=this.geometry.getAttribute(`uv`),this.weightAttribute=null,this.distribution=null}setWeightAttribute(e){return this.weightAttribute=e?this.geometry.getAttribute(e):null,this}build(){let e=this.indexAttribute,t=this.positionAttribute,n=this.weightAttribute,r=e?e.count/3:t.count/3,i=new Float32Array(r);for(let a=0;a<r;a++){let r=1,o=3*a,s=3*a+1,c=3*a+2;e&&(o=e.getX(o),s=e.getX(s),c=e.getX(c)),n&&(r=n.getX(o)+n.getX(s)+n.getX(c)),V.a.fromBufferAttribute(t,o),V.b.fromBufferAttribute(t,s),V.c.fromBufferAttribute(t,c),r*=V.getArea(),i[a]=r}let a=new Float32Array(r),o=0;for(let e=0;e<r;e++)o+=i[e],a[e]=o;return this.distribution=a,this}setRandomGenerator(e){return this.randomFunction=e,this}sample(e,t,n,r){let i=this._sampleFaceIndex();return this._sampleFace(i,e,t,n,r)}_sampleFaceIndex(){let e=this.distribution[this.distribution.length-1];return this._binarySearch(this.randomFunction()*e)}_binarySearch(e){let t=this.distribution,n=0,r=t.length-1,i=-1;for(;n<=r;){let a=Math.ceil((n+r)/2);if(a===0||t[a-1]<=e&&t[a]>e){i=a;break}e<t[a]?r=a-1:n=a+1}return i}_sampleFace(e,t,n,r,i){let a=this.randomFunction(),o=this.randomFunction();a+o>1&&(a=1-a,o=1-o);let s=this.indexAttribute,c=e*3,l=e*3+1,u=e*3+2;return s&&(c=s.getX(c),l=s.getX(l),u=s.getX(u)),V.a.fromBufferAttribute(this.positionAttribute,c),V.b.fromBufferAttribute(this.positionAttribute,l),V.c.fromBufferAttribute(this.positionAttribute,u),t.set(0,0,0).addScaledVector(V.a,a).addScaledVector(V.b,o).addScaledVector(V.c,1-(a+o)),n!==void 0&&(this.normalAttribute===void 0?V.getNormal(n):(V.a.fromBufferAttribute(this.normalAttribute,c),V.b.fromBufferAttribute(this.normalAttribute,l),V.c.fromBufferAttribute(this.normalAttribute,u),n.set(0,0,0).addScaledVector(V.a,a).addScaledVector(V.b,o).addScaledVector(V.c,1-(a+o)).normalize())),r!==void 0&&this.colorAttribute!==void 0&&(V.a.fromBufferAttribute(this.colorAttribute,c),V.b.fromBufferAttribute(this.colorAttribute,l),V.c.fromBufferAttribute(this.colorAttribute,u),H.set(0,0,0).addScaledVector(V.a,a).addScaledVector(V.b,o).addScaledVector(V.c,1-(a+o)),r.r=H.x,r.g=H.y,r.b=H.z),i!==void 0&&this.uvAttribute!==void 0&&(un.fromBufferAttribute(this.uvAttribute,c),dn.fromBufferAttribute(this.uvAttribute,l),er.fromBufferAttribute(this.uvAttribute,u),i.set(0,0).addScaledVector(un,a).addScaledVector(dn,o).addScaledVector(er,1-(a+o))),this}},E=1024,W=60,G={x0:-1,x1:24,z0:-11,z1:9},nr=-.12,rr=new F(-.62,.66,.42).normalize(),K={x0:-11,x1:-4},q=0,J=1,ir=2,Y=3,ar=2.8;function X(e){return()=>{e=e+0x6d2b79f5|0;let t=Math.imul(e^e>>>15,1|e);return(((t=t+Math.imul(t^t>>>7,61|t)^t)^t>>>14)>>>0)/4294967296}}var or=class{data=new Float32Array(E*E);constructor(e,t){let n=e=>Math.round((e+W)/120*E),r=(e,t,r,i,a,o=!1)=>{let s=Math.min(E,n(t)),c=Math.min(E,n(i));for(let t=Math.max(0,n(r));t<c;t+=1)for(let r=Math.max(0,n(e));r<s;r+=1){let e=t*E+r;(o||a>this.data[e])&&(this.data[e]=a)}};r(G.x0,G.x1,G.z0,G.z1,-2,!0);for(let t of e)r(t.x-t.w/2,t.x+t.w/2,t.z-t.d/2,t.z+t.d/2,t.y+t.h/2);for(let[e,n,i,a,o]of t)r(e-i/2,e+i/2,n-a/2,n+a/2,o)}at(e,t){let n=Math.floor((e+W)/120*E),r=Math.floor((t+W)/120*E);return n<0||r<0||n>=E||r>=E?0:this.data[r*E+n]}pick(e,t){let n=e.clone();for(let e=0;e<420;e+=1)if(n.addScaledVector(t,.4),Math.abs(n.x)<W&&Math.abs(n.z)<W&&n.y<Math.max(this.at(n.x,n.z),-.12))return n;return null}texture(){let e=new Uint16Array(this.data.length);for(let t=0;t<e.length;t+=1)e[t]=at.toHalfFloat(this.data[t]);let t=new c(e,E,E,S,U);return t.minFilter=t.magFilter=lt,t.needsUpdate=!0,t}},Z=`
#ifndef LIFT
#define LIFT 0.16
#endif
uniform sampler2D uNoise;
uniform sampler2D uHeights;
uniform vec3 uSweep;   // progress of points, mesh, simulation
uniform vec4 uLens;    // xyz centre, w radius
uniform float uTime;
uniform vec3 uSun;
const vec3 HAZE = vec3(0.020, 0.031, 0.062);
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float sweepCoord(vec3 p) { return clamp(p.x * 0.7 - p.z * 0.3 + p.y * 0.22, -66.0, 84.0) + (texture2D(uNoise, p.xz * 0.02 + p.y * 0.012).g - 0.5) * 12.0; }
// x: points, y: mesh, z: simulation (0 or 1 each). w: brightness of the travelling seam.
vec4 stateAt(vec3 p) {
  float s = sweepCoord(p);
  vec3 edge = mix(vec3(-78.0), vec3(96.0), uSweep);
  vec3 on = step(vec3(s), edge);
  vec3 band = exp(-abs(edge - s) * 1.5) * step(0.001, uSweep) * step(uSweep, vec3(0.999));
  float seam = max(band.x, max(band.y, band.z));
  float ring = distance(p, uLens.xyz) - uLens.w;
  if (uLens.w > 0.01 && ring < 0.0) on.x = 1.0;
  if (uLens.w > 0.01) seam = max(seam, exp(-abs(ring) * 4.5) * 0.4);
  return vec4(on, seam);
}
vec3 lampColour(float h) {
  return h < 0.52 ? vec3(1.0, 0.60, 0.27) : h < 0.82 ? vec3(1.0, 0.82, 0.58) : vec3(0.62, 0.82, 1.0);
}
vec3 skyAt(vec3 d) {
  float h = max(d.y, 0.0);
  vec3 c = mix(vec3(0.024, 0.036, 0.074), vec3(0.011, 0.021, 0.056), smoothstep(0.0, 0.3, h));
  c += vec3(0.095, 0.044, 0.016) * exp(-h * 15.0) * exp(-max(cameraPosition.y - 24.0, 0.0) * 0.035);
  return mix(c, vec3(0.003, 0.006, 0.019), smoothstep(0.12, 0.8, h));
}
vec2 cellSize(float seed) { return vec2(0.27 + fract(seed * 7.3) * 0.16, 0.36 + fract(seed * 3.7) * 0.06); }
// Whether a window is lit, and its colour. Tenants light whole runs of a floor.
vec4 tenant(vec2 id, float seed) {
  float run = hash(vec2(floor(id.x / 4.0) + seed * 91.0, id.y * 1.7 + seed * 53.0));
  float one = hash(id + seed * 137.0);
  float density = 0.12 + fract(seed * 11.7) * 0.34;
  float lit = step(run, density * 0.62) * step(one, 0.86) + step(one, density * 0.36);
  float warm = hash(vec2(floor(id.x / 4.0) * 3.1 + seed * 17.0, id.y + 9.0));
  return vec4(lampColour(fract(warm * 0.6 + seed * 0.55)), min(lit, 1.0) * (0.45 + 0.9 * hash(id * 1.7 + 3.0)));
}
float heightAt(vec2 p) { return texture2D(uHeights, p / ${120 .toFixed(1)} + 0.5).r; }
float openness(vec3 p, vec3 n) {
  vec3 q = p + n * LIFT;
  float o = 0.0;
  for (int i = 0; i < 6; i++) {
    float a = float(i) * 1.0472 + 0.35;
    vec2 d = vec2(cos(a), sin(a));
    float reach = mod(float(i), 2.0) > 0.5 ? 1.4 : 5.0;
    float slope = max((heightAt(q.xz + d * 0.4) - q.y) / 0.4, (heightAt(q.xz + d * reach) - q.y) / reach);
    o += slope > 0.0 ? slope / sqrt(1.0 + slope * slope) : 0.0;
  }
  return pow(1.0 - o / 6.0, 1.2);
}
float sunlight(vec3 p, vec3 n) {
  float lit = 1.0;
  float t = 0.2 + 0.2 * hash(p.xz * 37.0 + p.y * 11.0);
  for (int i = 0; i < 56; i++) {
    vec3 q = p + n * LIFT + uSun * t;
    lit = min(lit, clamp((q.y - heightAt(q.xz)) * 2.4 / (0.4 + t * 0.12) + 0.5, 0.0, 1.0));
    t += 0.2 + t * 0.042;
  }
  return lit;
}
vec3 clayLook(vec3 p, vec3 n, float simulated, float lines) {
  vec3 clay = mix(vec3(0.105, 0.135, 0.205), vec3(0.165, 0.150, 0.140), simulated * 0.8);
  float direct = max(dot(n, uSun), 0.0);
  if (direct > 0.0) direct *= sunlight(p, n);
  vec3 c = clay * (vec3(0.30, 0.42, 0.70) * openness(p, n) + vec3(2.5, 2.15, 1.75) * direct);
  return c + vec3(0.24, 0.44, 0.86) * lines * 0.4;
}
vec3 finish(vec3 c, vec3 p, float seam, float distance) {
  c += vec3(1.0, 0.60, 0.20) * seam * 1.6;
  float haze = 1.0 - exp(-pow(distance * 0.0056, 1.35));
  vec3 glow = mix(HAZE + vec3(0.060, 0.028, 0.009) * exp(-max(p.y, 0.0) * 0.07) * exp(-max(cameraPosition.y - 24.0, 0.0) * 0.035), vec3(0.004, 0.007, 0.015), uSweep.x);
  return mix(c, glow, haze);
}
`,Q=e=>e;function sr(e,t,n){return new v({uniforms:Q({...e}),defines:t?{}:{LIFT:`2.6`},side:t?0:2,vertexShader:`
      ${t?`attribute vec3 traits;`:`attribute vec3 traits; attribute vec2 facade;`}
      varying vec3 vW; varying vec3 vN; varying vec2 vU; varying vec3 vTraits; varying vec3 vL; varying vec3 vD;
      void main() {
        vec4 w = vec4(position, 1.0);
        ${t?`w = instanceMatrix * w;
        vD = vec3(instanceMatrix[0][0], instanceMatrix[1][1], instanceMatrix[2][2]);
        vL = position * vD;
        vU = vec2(abs(normal.x) > 0.5 ? -w.z * sign(normal.x) : w.x * sign(normal.z), w.y);`:`vD = vec3(9.0); vL = vec3(0.0); vU = facade;`}
        vW = w.xyz; vN = normal; vTraits = traits;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,fragmentShader:`
      varying vec3 vW; varying vec3 vN; varying vec2 vU; varying vec3 vTraits; varying vec3 vL; varying vec3 vD;
      ${Z}
      // Looks through the glass into a box-shaped room, so near windows have real depth.
      vec3 room(vec2 f, vec3 ray, vec2 id, vec3 lamp) {
        vec3 d = ray + vec3(1e-4);
        vec3 far = vec3(d.x > 0.0 ? 1.0 - f.x : -f.x, d.y > 0.0 ? 1.0 - f.y : -f.y, 1.0) / d;
        float t = min(far.x, min(far.y, max(far.z, 0.0)));
        vec3 hit = vec3(f, 0.0) + d * t;
        float shade = 0.5;
        if (t == far.y) shade = d.y > 0.0 ? 0.75 + 2.6 * smoothstep(0.20, 0.12, abs(hit.x - 0.5)) * step(0.15, hit.z) : 0.26;
        else if (t == far.z) shade = 0.66 - 0.45 * step(hit.y, 0.3 + 0.35 * hash(id + floor(hit.x * 4.0))) ;
        shade *= 1.0 - 0.45 * hit.z;
        return lamp * shade;
      }
      void main() {
        vec3 n = normalize(gl_FrontFacing ? vN : -vN);
        vec4 st = stateAt(vW);
        float isMesh = st.y;
        float isPoints = st.x * (1.0 - isMesh);
        vec3 toEye = cameraPosition - vW;
        float distance = length(toEye);
        vec3 view = toEye / distance;
        float seed = vTraits.x, style = vTraits.y, top = vTraits.z;
        vec3 toEdge = vD * 0.5 - abs(vL) + abs(n) * 99.0;
        float edge = min(toEdge.x, min(toEdge.y, toEdge.z));
        float pixel = max(fwidth(vU.x), fwidth(vU.y));
        float wall = 1.0 - step(0.5, abs(n.y));
        vec3 colour = vec3(0.0);

        if (isMesh > 0.5) {
          float lines = ${t?`1.0 - smoothstep(0.0, max(fwidth(edge) * 1.2, 0.02), edge)`:`0.0`};
          vec2 g = abs(fract(vU / vec2(1.6, 1.8) + 0.5) - 0.5) * vec2(1.6, 1.8) / max(fwidth(vU), vec2(1e-4));
          float web = (1.0 - clamp(min(g.x, g.y), 0.0, 1.0)) * wall * (1.0 - smoothstep(0.25, 0.7, pixel));
          colour = clayLook(vW, n, st.z, max(lines, web * 0.45));
        } else if (isPoints > 0.5) {
          colour = vec3(0.0025, 0.0045, 0.010);
        } else {
          ${n?`float open = openness(vW, n);`:`float open = 0.85;`}
          float grain = texture2D(uNoise, vU * 0.35).g;
          vec3 skin = mix(vec3(0.028, 0.042, 0.066), vec3(0.105, 0.090, 0.076), step(0.55, fract(seed * 5.1)) * fract(seed * 9.1)) * (0.7 + 0.6 * grain);
          // Light spilling up from the streets, and a trace of sky.
          float street = exp(-max(vW.y, 0.0) * 0.36);
          vec3 ambient = vec3(0.16, 0.22, 0.42) * open * (0.45 + 0.55 * max(n.y, 0.0)) + vec3(1.0, 0.55, 0.22) * street * (0.55 + 0.45 * wall) * 0.85;
          colour = skin * ambient;
          if (wall > 0.5 && style < 2.5) {
            vec2 cell = cellSize(seed) * (style > 1.5 ? vec2(2.2, 1.7) : vec2(1.0));
            vec2 grid = vU / cell;
            vec2 id = floor(grid);
            vec2 f = grid - id;
            vec4 lamp = tenant(id, seed);
            if (style > 1.5) lamp.a = max(lamp.a, step(vU.y, 0.9) * 0.9);
            float blur = max(fwidth(grid.x), fwidth(grid.y));
            vec2 rim = fract(seed * 23.0) < 0.4 ? vec2(0.05, 0.17) : fract(seed * 23.0) < 0.7 ? vec2(0.17, 0.07) : vec2(0.10, 0.12);
            vec2 aa = fwidth(grid) * 0.75 + 0.012;
            vec2 inside = smoothstep(rim - aa, rim + aa, f) * smoothstep(rim - aa, rim + aa, 1.0 - f);
            float glass = inside.x * inside.y;
            // Glass mirrors the sky and the glow along the horizon.
            vec3 bounce = reflect(-view, n);
            float fresnel = 0.05 + 0.75 * pow(1.0 - max(dot(n, view), 0.0), 4.0);
            vec3 mirror = skyAt(bounce) * 1.6 + vec3(0.11, 0.07, 0.045) * exp(-abs(bounce.y) * 7.0) * (0.4 + 1.2 * texture2D(uNoise, vec2(atan(bounce.x, bounce.z) * 0.9, bounce.y * 0.6)).b);
            vec3 pane = vec3(0.006, 0.009, 0.015) + mirror * fresnel * (0.5 + 0.5 * open) + vec3(0.010, 0.018, 0.036) * open;
            vec3 inner = lamp.rgb * 0.62;
            ${n?`if (blur < 0.16 && lamp.a > 0.0) {
              vec3 tangent = vec3(n.z, 0.0, -n.x);
              vec3 ray = vec3(dot(-view, tangent) / cell.x, -view.y / cell.y, dot(-view, -n) / 0.55);
              float blind = step(hash(id * 2.3 + seed), 0.3) * step(1.0 - hash(id + 5.0) * 0.8, f.y);
              vec3 deep = mix(room(clamp(f, 0.001, 0.999), ray, id, lamp.rgb), lamp.rgb * 0.34, blind);
              inner = mix(deep, inner, smoothstep(0.05, 0.15, blur));
            }`:``}
            vec3 close = mix(colour, pane + inner * lamp.a * 1.9, glass);
            // Too small to resolve: gather windows into larger glints instead of shimmering.
            vec2 grid2 = vU / (cell * vec2(3.0, 2.0));
            vec2 f2 = fract(grid2) - 0.5;
            vec4 lamp2 = tenant(floor(grid2) + 71.0, seed);
            float glint = exp(-dot(f2, f2) * 9.0);
            float even = smoothstep(0.45, 1.2, max(fwidth(grid2.x), fwidth(grid2.y)));
            vec3 distant = colour + pane * 0.6 + mix(lamp2.rgb * lamp2.a * glint * 0.95, vec3(1.0, 0.72, 0.45) * 0.085, even);
            colour = mix(close, distant, smoothstep(0.42, 1.05, blur));
            ${t?`
            float corner = min(toEdge.x, toEdge.z);
            float led = 1.0 - smoothstep(0.02, 0.05 + pixel, corner);
            float show = fract(seed * 41.0);
            if (style < 0.5 && show > 0.74) colour += (show > 0.92 ? vec3(0.42, 0.30, 1.0) : show > 0.83 ? vec3(0.25, 0.62, 1.0) : vec3(1.0, 0.78, 0.5)) * led * 1.1 * min(1.0, 0.09 / (pixel + 0.02));
            if (style < 0.5 && top > 9.0 && fract(seed * 29.0) > 0.45) {
              float crown = smoothstep(top - 0.9, top - 0.1, vW.y);
              colour += lampColour(fract(seed * 3.3)) * crown * (0.35 + 0.65 * step(0.4, fract(vU.x * 2.2))) * 0.85;
            }
            if (style > 0.5 && style < 1.5) {
              float tier = fract((vW.y - 1.0) / ${ar.toFixed(2)});
              float fin = smoothstep(0.32, 0.5, abs(fract(vU.x * 2.6) - 0.5));
              vec3 silver = mix(vec3(1.0, 0.80, 0.56), vec3(0.74, 0.87, 1.0), smoothstep(8.0, 46.0, vW.y));
              colour += silver * (exp(-tier * 2.7) * 0.85 + 0.13) * (0.25 + fin) * (0.55 + 0.45 * open);
              float sweep = exp(-abs(fract(vW.y / 62.0 - uTime * 0.045) - 0.5) * 26.0);
              colour += silver * sweep * fin * 1.1;
            }`:`colour += vec3(0.45, 0.72, 1.0) * smoothstep(top - 1.1, top - 0.2, vW.y) * 0.65;`}
          }
          if (style > 2.5 && n.y > 0.5) colour += vec3(1.0, 0.62, 0.3) * 0.02 * street;
        }
        gl_FragColor = vec4(finish(colour, vW, st.w, distance), 1.0);
      }`})}var cr=class{heights;group=new p;mesh;shadows;position=[];velocity=[];radius=[];wait=[];life=[];random=X(5);constructor(e,t=90){this.heights=e,this.mesh=new ie(new tr(1,24,16),new j({roughness:.3,clearcoat:.7,clearcoatRoughness:.2}),t);let n=new oe(1,20).rotateX(-Math.PI/2);this.shadows=new ie(n,new T({color:0,transparent:!0,opacity:.42,depthWrite:!1}),t),this.mesh.frustumCulled=this.shadows.frustumCulled=!1;let r=[0xffa62e,0xf4efe4,0xe2553a,4891647].map(e=>new N(e));for(let e=0;e<t;e+=1)this.position.push(new F),this.velocity.push(new F),this.radius.push(.42+this.random()*.42),this.wait.push(this.random()*5),this.life.push(0),this.mesh.setColorAt(e,r[e%r.length]),this.spawn(e);this.group.add(this.mesh,this.shadows)}spawn(e){let t=this.random;this.position[e].set(-16+t()*46,40+t()*16,-34+t()*40),this.velocity[e].set((t()-.5)*5,0,(t()-.2)*5),this.life[e]=11+t()*6}step(e){let t=1/90;for(let n=Math.min(e,.05);n>0;n-=t)this.position.forEach((e,n)=>{if(this.wait[n]>0){this.wait[n]-=t;return}let r=this.velocity[n],i=this.radius[n];this.life[n]-=t,r.y-=20*t;for(let n of[`x`,`z`]){let a=e[n]+r[n]*t,o=a+Math.sign(r[n])*i;(n===`x`?this.heights.at(o,e.z):this.heights.at(e.x,o))>e.y?r[n]*=-.6:e[n]=a}e.y+=r.y*t;let a=this.heights.at(e.x,e.z)+i;e.y<a&&(e.y=a,r.y<0&&(r.y*=-.58),r.x*=.985,r.z*=.985,a>2&&Math.hypot(r.x,r.z)<1.2&&(r.x+=(this.random()-.5)*1.6,r.z+=this.random()*1.2)),(e.y<-.12-i||this.life[n]<0)&&(this.spawn(n),this.wait[n]=this.random()*1.5)})}sync(e){let t=new O;this.position.forEach((n,r)=>{let i=this.wait[r]>0?0:this.radius[r]*e*Math.min(1,this.life[r]*2);this.mesh.setMatrixAt(r,t.makeScale(i,i,i).setPosition(n));let a=this.heights.at(n.x,n.z),o=a<-1?0:i*Math.max(0,1.15-(n.y-a)*.07);this.shadows.setMatrixAt(r,t.makeScale(o,1,o).setPosition(n.x-rr.x*.1,a+.03,n.z))}),this.mesh.instanceMatrix.needsUpdate=!0,this.shadows.instanceMatrix.needsUpdate=!0,this.group.visible=e>.01}},se=`
uniform sampler2D uMap; uniform float uGone; uniform float uIn; uniform vec2 uCover; uniform vec2 uShift; uniform float uZoom; uniform float uExposure;
varying vec2 vUv;
// Undoes the filmic tone mapping applied at the end, so the footage keeps its own colours.
const mat3 IN = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
const mat3 OUT = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
vec3 untone(vec3 y) {
  y = clamp(inverse(OUT) * y, 0.0, 0.97);
  vec3 a = 1.0 - 0.983729 * y;
  vec3 b = 0.0245786 - 0.4329510 * y;
  vec3 c = -(0.000090537 + 0.238081 * y);
  vec3 v = (-b + sqrt(max(b * b - 4.0 * a * c, 0.0))) / (2.0 * a);
  return max(inverse(IN) * v * 0.6 / uExposure, 0.0);
}
void main() {
  vec2 uv = (vUv - 0.5) * uCover / uZoom + 0.5 + uShift;
  vec3 s = texture2D(uMap, clamp(uv, 0.002, 0.998)).rgb;
  float light = max(s.r, max(s.g, s.b));
  vec3 linear = mix(s / 12.92, pow((s + 0.055) / 1.055, vec3(2.4)), step(0.04045, s));
  // Dark areas give way first and lit windows last, so its lights seem to become the city's.
  float keep = 1.0 - smoothstep(0.0, 1.0, (uGone * 1.7 - light * 0.7));
  gl_FragColor = vec4(untone(linear), keep * uIn);
}`,rt=class{frame=new p;footage;video=null;texture=null;glow;playing=!1;loaded=!1;fadeIn=0;cover=0;presence=0;constructor(e){this.footage=new I(new s(2,2),new v({uniforms:{uMap:{value:null},uGone:{value:0},uIn:{value:0},uCover:{value:new l(1,1)},uShift:{value:new l},uZoom:{value:1.05},uExposure:{value:e}},vertexShader:`varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,fragmentShader:se,transparent:!0,depthTest:!1,depthWrite:!1})),this.footage.frustumCulled=!1,this.footage.renderOrder=20,this.footage.visible=!1;let t=new T({color:263691,depthTest:!1,depthWrite:!1,transparent:!0}),n=new T({color:1712949,depthTest:!1,depthWrite:!1,transparent:!0}),r=new T({color:4861976,depthTest:!1,depthWrite:!1,transparent:!0}),i=(e,t,n,r,i,a=22)=>{let o=new I(new s(n,r),i);o.position.set(e,t,0),o.renderOrder=a,o.frustumCulled=!1,this.frame.add(o)};for(let e=-4;e<=4;e+=1){let a=e*2.45+.72;i(a,0,.06,9,t),i(a-.034,0,.009,9,n),i(a+.033,0,.007,9,r)}i(0,1.62,26,.09,t),i(0,1.573,26,.007,r),i(0,-2.3,26,1.9,t),i(0,-1.347,26,.01,n),this.glow=new v({transparent:!0,depthTest:!1,depthWrite:!1,blending:2,uniforms:{uAmount:{value:1}},vertexShader:`varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,fragmentShader:`
        varying vec2 vP; uniform float uAmount;
        void main() {
          // The ceiling plane recedes to a vanishing point just above eye level.
          float drop = vP.y - 0.16;
          vec3 c = vec3(0.0);
          if (drop > 0.05) {
            float depth = 1.0 / drop;
            vec2 q = vec2(vP.x * depth * 0.62, depth * 1.15);
            vec2 f = (fract(q) - 0.5) * vec2(1.0, 0.8);
            c = vec3(1.0, 0.74, 0.44) * exp(-dot(f, f) * 150.0) * smoothstep(4.5, 1.0, depth) * 0.032;
          }
          c += vec3(0.010, 0.007, 0.005) * smoothstep(-1.4, 1.6, vP.y);
          gl_FragColor = vec4(c * uAmount, 1.0);
        }`});let a=new I(new s(26,9),this.glow);a.frustumCulled=!1,a.renderOrder=21,this.frame.add(a)}setVideo(e,t=!1){this.fadeIn=+!!t,this.loaded=!1,this.texture?.dispose(),this.video=e,this.texture=e?new u(e):null,this.texture&&(this.texture.colorSpace=``,this.texture.needsUpdate=!0),this.footage.material.uniforms.uMap.value=this.texture}get hasFootage(){return!this.loaded&&this.video&&this.video.readyState>=2&&this.video.videoWidth&&(this.loaded=!0),this.loaded}play(e){this.video&&e!==this.playing&&(this.playing=e,e?this.video.play().catch(()=>{this.playing=!1}):this.video.pause())}update(e,t,n,r,i){let a=D.clamp(e/.42,0,1);this.frame.visible=a<1;let o=D.lerp(2.9,.45,a*a);this.frame.position.set(-r.x*.16,-r.y*.1,-o).applyMatrix4(i.matrixWorld),this.frame.quaternion.copy(i.quaternion),this.glow.uniforms.uAmount.value=1-a;let s=this.hasFootage;this.fadeIn=s?t===0?1:Math.min(1,this.fadeIn+t*1.6):0;let c=D.smoothstep(e,.1,.6);if(this.footage.visible=s&&c<1,this.cover=this.footage.visible&&c===0?this.fadeIn:0,this.presence=this.footage.visible?this.fadeIn*(1-c):0,!this.footage.visible||!this.video)return;let l=this.footage.material.uniforms,u=n/(this.video.videoWidth/this.video.videoHeight);l.uCover.value.set(Math.min(1,u),Math.min(1,1/u));let d=1.22+c*.45;l.uZoom.value=d;let f=.5-l.uCover.value.x*.5/d;l.uShift.value.set(Math.max(-f,-.075)+r.x*.008,r.y*.006),l.uGone.value=c,l.uIn.value=this.fadeIn}dispose(){this.play(!1),this.texture?.dispose()}},dr=[{eye:[-5,26,50],look:[9,27,-20],fov:52},{eye:[-14,43,64],look:[9,21,-14],fov:48},{eye:[-22,30,34],look:[14,17,-20],fov:46},{eye:[-7,15,21],look:[22,14,-20],fov:46},{eye:[-13,22,27],look:[16,9,-14],fov:46}],ei=1.05,$=(e,t,n)=>{let r=D.clamp((e-t)/(n-t),0,1);return r*r*(3-2*r)},ti={name:`LakeWater`,uniforms:{color:{value:null},tDiffuse:{value:null},textureMatrix:{value:null},uTime:{value:0},uDark:{value:0}},vertexShader:`
    uniform mat4 textureMatrix; varying vec4 vUv4; varying vec3 vW;
    void main() { vUv4 = textureMatrix * vec4(position, 1.0); vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,fragmentShader:`
    uniform sampler2D tDiffuse; uniform float uTime; uniform float uDark; varying vec4 vUv4; varying vec3 vW;
    void main() {
      vec2 p = vW.xz;
      vec2 r = vec2(sin(p.x * 2.1 + uTime * 0.9 + sin(p.y * 1.1)) + sin(p.y * 4.7 - uTime * 1.2 + p.x * 1.4), cos(p.y * 3.4 + uTime * 0.8 + p.x) + sin(p.x * 5.9 + uTime - p.y * 2.0)) * 0.5;
      vec3 view = normalize(cameraPosition - vW);
      vec3 mirror = vec3(0.0);
      // Ripples stretch reflected lights towards the viewer.
      for (int i = -2; i <= 2; i++) {
        vec4 uv = vUv4; uv.xy += (r * vec2(0.0035, 0.011) + vec2(0.0, float(i) * 0.009)) * uv.w;
        mirror += texture2DProj(tDiffuse, uv).rgb * 0.2;
      }
      float fresnel = 0.24 + 0.76 * pow(1.0 - max(view.y, 0.0), 3.0);
      vec3 deep = mix(vec3(0.006, 0.020, 0.032), vec3(0.002, 0.005, 0.010), uDark);
      gl_FragColor = vec4(mix(deep, mirror, fresnel), 1.0);
    }`},ni=class{options;renderer;composer;bloom;city;camera=new w(44,1,.4,1200);water;office;lampSize;photos=new p;photoMaterials=[];raycaster=new b;pointer=new l(0,0);sway=new l(0,0);lens=new F(12,12,-20);pointerActive=!1;lensRadius=0;progress=0;target=0;frame=0;last=0;lastDraw=0;lastInput=0;slowFrames=0;singleFrame=!0;started=0;ratio=1;quality=1.5;running=!1;disposed=!1;size=new l(1,1);constructor(e,t={}){this.options=t,this.renderer=new i({canvas:e,antialias:!1,powerPreference:`high-performance`}),this.renderer.toneMapping=4,this.renderer.toneMappingExposure=ei,this.city=function(e){let t=new tt,n=function(){let e=X(1312),t=[],n=(e,n,r,i,a,o,s,c,l=o)=>{o>a&&r>0&&i>0&&t.push({x:e,y:(a+o)/2,z:n,w:r,h:o-a,d:i,seed:s,style:c,top:l})},r=(t,r,i,a,o,s)=>{n(t,r,i*.96,a*.96,o,o+.14,s,Y);for(let c=0;c<3;c+=1)n(t+(e()-.5)*i*.5,r+(e()-.5)*a*.5,i*(.14+e()*.2),a*(.14+e()*.2),o,o+.3+e()*.55,s,Y)},i=(t,i,a,o,s)=>{let c=e(),l=e();if(l<.3){let r=s*(.58+e()*.14),l=r+(s-r)*.55;n(t,i,a,o,0,r,c,q,s),n(t,i,a*.78,o*.78,r,l,c,q,s),n(t,i,a*.54,o*.54,l,s,c,q),n(t,i,.12,.12,s,s+2.4,c,Y)}else l<.52?(n(t-a*.27,i,a*.42,o,0,s*.9,c,q),n(t+a*.27,i,a*.42,o*.88,0,s,c,q),n(t,i,a*.2,o*.7,0,s*1.05,c,Y),r(t+a*.27,i,a*.42,o*.88,s,c)):l<.7?(n(t,i,a,o*.62,0,s*.95,c,q,s),n(t,i,a*.62,o,0,s,c,q),r(t,i,a*.62,o*.8,s,c)):(n(t,i,a,o,0,s,c,q),r(t,i,a,o,s,c))};for(let t of[-49,-36,-23.5,4.5,17.5,30.5,43.5])for(let r=-52;r<=40;r+=13){if(t>G.x0-1&&t<G.x1+1&&r>G.z0-5&&r<G.z1+5||t===17.5&&r===-26||t===30.5&&r===-13||t===-23.5&&r===-13||t===-23.5&&r===-39)continue;let a=t===-23.5||t===4.5,o=r>20,s=.7+e()*1.1;n(t,r,10.2,10.2,0,s,e(),ir);let c=e()<.35?1:2;for(let n=0;n<c;n+=1){let s=3.4+e()*1.7,l=3.4+e()*1.7,u=7+e()**1.6*19+(a?7+e()*8:0);o&&(u=Math.abs(t)>28?Math.min(u,19):4+e()*6),r>33&&Math.abs(t)<28&&(u=2+e()*3);let d=c===1?0:n?2.45:-2.45;i(t+(e()-.5)*(c===1?2:.5)+d,r+(e()-.5)*3.6,s,l,u)}}let a=17.5;n(a,-27,11,11,0,1,.42,ir);for(let e=0;e<16;e+=1){let t=1+e*ar,r=t+ar,i=t=>Math.max(0,4.9-Math.floor((e+t)/4)*1.15-e*.055),o=2.5-e*.085;n(a,-27,o,o,t,r,.42,J,62);for(let s=0;s<4;s+=1){let c=i(s),l=1.75-e*.045;if(c<o*.55)continue;let u=c/2,d=[[1,0],[0,1],[-1,0],[0,-1]][s];n(a+d[0]*u,-27+d[1]*u,d[0]?c:l,d[1]?c:l,t,r,.42,J,62)}}n(a,-27,.75,.75,45.8,51,.42,J,62),n(a,-27,.36,.36,51,56.5,.42,J,62),n(a,-27,.12,.12,56.5,62,.42,Y);for(let e=-58;e<58;e+=4)n(-12.4,e+2,.75,3.96,1.05,1.28,.1,Y),n(-12.4,e+2,.24,.24,0,1.05,.1,Y);return n((G.x0+G.x1)/2,G.z1+.45,G.x1-G.x0+1.8,.9,-.3,.12,.3,Y),n((G.x0+G.x1)/2,G.z0-.45,G.x1-G.x0+1.8,.9,-.3,.12,.3,Y),n(G.x0-.45,(G.z0+G.z1)/2,.9,G.z1-G.z0,-.3,.12,.3,Y),n(G.x1+.45,(G.z0+G.z1)/2,.9,G.z1-G.z0,-.3,.12,.3,Y),t.sort((e,t)=>t.z-e.z||Math.abs(e.x)-Math.abs(t.x))}(),r=function(){let e=[],t=(t,n,r,i,a,o)=>{let s=[],c=[],l=[],u=Array.from({length:45},(e,t)=>a(t/44)),f=u[0].length,p=[0];for(let e=0;e<f;e+=1){let t=u[0][e],n=u[0][(e+1)%f];p.push(p[e]+Math.hypot(n[0]-t[0],n[1]-t[1]))}let m=(e,a)=>{let[d,m]=u[e][a%f],h=Math.min(e/44*r,o?o(d,m):r);s.push(t+d,h,n+m),c.push(i*400+p[a],h),l.push(i,q,r)};for(let e=0;e<44;e+=1)for(let t=0;t<f;t+=1)m(e,t),m(e+1,t),m(e,t+1),m(e,t+1),m(e+1,t),m(e+1,t+1);let h=u[44];for(let e=0;e<f;e+=1)for(let[a,u]of[[0,0],h[(e+1)%f],h[e]])s.push(t+a,o?o(a,u):r,n+u),c.push(0,r),l.push(i,Y,r);let g=new k;g.setAttribute(`position`,new d(s,3)),g.setAttribute(`facade`,new d(c,2)),g.setAttribute(`uv`,new d(c,2)),g.setAttribute(`traits`,new d(l,3)),g.computeVertexNormals();let _=g.getAttribute(`normal`);if(_.getX(0)*u[0][0][0]+_.getZ(0)*u[0][0][1]<0)for(let e=0;e<_.count;e+=1)_.setXYZ(e,-_.getX(e),-_.getY(e),-_.getZ(e));e.push(g)},n=(e,t,n=5)=>{let r=[];for(let i=0;i<4;i+=1)for(let a=0;a<n;a+=1){let o=a/n*2-1,[s,c]=[[o,-1],[1,o],[-o,1],[-1,-o]][i];r.push([(s*Math.cos(t)-c*Math.sin(t))*e,(s*Math.sin(t)+c*Math.cos(t))*e])}return r},r=(e,t,n=36)=>Array.from({length:n},(r,i)=>[Math.cos(i/n*Math.PI*2)*e,Math.sin(i/n*Math.PI*2)*t]),i=e=>{let t=[90,210,330].map(t=>[Math.cos(D.degToRad(t))*e,Math.sin(D.degToRad(t))*e]);return t.flatMap((e,n)=>{let r=t[(n+1)%3];return[0,1,2,3].map(t=>[e[0]+(r[0]-e[0])*t/4,e[1]+(r[1]-e[1])*t/4])})};t(30.5,-13,31,.63,e=>n(2.75,e*Math.PI/2)),t(-23.5,-13,30,.21,()=>r(3.5,2.7),e=>26.5+e*1),t(-26,-40,36,.87,()=>i(3.6),(e,t)=>28.5+t*2.1),t(-20,-37,31,.87,()=>i(3.2),(e,t)=>24.5+t*2.1);let a=cn(e);return e.forEach(e=>e.dispose()),{geometry:a,footprints:[[30.5,-13,5.4,5.4,31],[-23.5,-13,5.6,4.4,26],[-26,-40.4,4,4,28],[-20,-37.4,3.6,3.6,24]]}}(),i=new or(n,r.footprints),o={uNoise:{value:function(){let e=X(7),t=[4,8,16,32,64,128].map(t=>{let n=Float32Array.from({length:t*t},e);return(e,r)=>{let i=e/256*t,a=r/256*t,o=Math.floor(i),s=Math.floor(a),c=e=>e*e*(3-2*e),l=c(i-o),u=c(a-s),d=(e,r)=>n[r%t*t+e%t];return(d(o,s)*(1-l)+d(o+1,s)*l)*(1-u)+(d(o,s+1)*(1-l)+d(o+1,s+1)*l)*u}}),n=(e,n,r)=>{let i=0,a=0;return r.forEach((r,o)=>{r&&(i+=r*t[o](e,n),a+=r)}),i/a},r=new Uint8Array(262144);for(let e=0;e<256;e+=1)for(let t=0;t<256;t+=1){let i=(e*256+t)*4;r[i]=n(t,e,[1,.6,.35,.2,0,0])*255,r[i+1]=n(t,e,[0,.4,.8,.8,.5,.2])*255,r[i+2]=n(t,e,[0,0,0,.5,.9,1])*255,r[i+3]=255}let i=new c(r,256,256,re);return i.wrapS=i.wrapT=C,i.minFilter=ut,i.magFilter=lt,i.generateMipmaps=!0,i.anisotropy=4,i.needsUpdate=!0,i}()},uHeights:{value:i.texture()},uSweep:{value:new F},uLens:{value:new ee(0,0,0,0)},uTime:{value:0},uSun:{value:rr}},s=new O,u=(e,t)=>{let n=new ue(1,1,1);n.setAttribute(`traits`,new et(new Float32Array(e.flatMap(e=>[e.seed,e.style,e.top])),3));let r=new ie(n,sr(o,!0,t),e.length);return e.forEach((e,t)=>r.setMatrixAt(t,s.makeScale(e.w,e.h,e.d).setPosition(e.x,e.y,e.z))),r.frustumCulled=!1,r};t.add(u(n,!0));let f=new I(r.geometry,sr(o,!1,!0));t.add(f);let h=u(function(){let e=X(77),t=[];for(;t.length<2300;){let n=(e()-.5)*460,r=-270+e()*330;if(Math.abs(n)<57&&r>-60||r>20&&Math.abs(n)<80||(n%13+13)%13<3||(r%13+13)%13<3)continue;let i=Math.hypot(n,r),a=Math.exp(-((n+70)**2+(r+150)**2)/1500)+Math.exp(-((n-90)**2+(r+105)**2)/1300),o=e()<.12+a*.6?5+e()*(9+a*24):.8+e()*2.2;if(i>265)continue;let s=2.5+e()*3.6;t.push({x:n,y:o/2,z:r,w:s,h:o,d:2.5+e()*3.6,seed:e(),style:q,top:o})}return t}(),!1);h.renderOrder=1,t.add(h);let g=new ne;g.absarc(0,0,420,0,Math.PI*2);let b=new y;b.moveTo(G.x0,-G.z1),b.lineTo(G.x1,-G.z1),b.lineTo(G.x1,-G.z0),b.lineTo(G.x0,-G.z0),b.closePath(),g.holes.push(b);let x=new I(new ae(g,48).rotateX(-Math.PI/2),function(e){return new v({uniforms:Q({...e}),vertexShader:`varying vec3 vW; void main() { vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }`,fragmentShader:`
      varying vec3 vW;
      ${Z}
      // Pools of light under rows of street lamps, on a grid of roads.
      float pools(vec2 p, float along) { vec2 q = vec2(abs(p.x), (fract(p.y / along) - 0.5) * along); return exp(-dot(q, q) * 0.85); }
      void main() {
        vec2 p = vW.xz;
        vec4 st = stateAt(vW);
        float distance = length(cameraPosition - vW);
        vec3 colour;
        float highway = step(${K.x0.toFixed(1)}, p.x) * step(p.x, ${K.x1.toFixed(1)});
        // Street centres lie halfway between the building plots.
        float rowZ = fract((p.y + 52.0) / 13.0 + 0.5) * 13.0 - 6.5;
        rowZ = 6.5 - abs(rowZ);
        float columnX = p.x > -4.0 ? fract((p.x + 2.0) / 13.0) * 13.0 : fract((p.x + 29.75) / 12.75) * 12.75;
        columnX = min(columnX, 13.0 - columnX);
        float roadX = 1.0 - smoothstep(1.15, 1.25, columnX);
        float roadZ = 1.0 - smoothstep(1.15, 1.25, rowZ);
        float road = max(highway, max(roadX, roadZ));
        float grain = texture2D(uNoise, p * 0.12).g;
        if (st.y > 0.5) {
          vec2 g = abs(fract(p * 0.4) - 0.5) / fwidth(p * 0.4);
          float lines = (1.0 - clamp(min(g.x, g.y), 0.0, 1.0)) * 0.4 * (1.0 - smoothstep(60.0, 120.0, distance));
          colour = clayLook(vW, vec3(0.0, 1.0, 0.0), st.z, lines) * 0.8;
        } else if (st.x > 0.5) {
          colour = vec3(0.0022, 0.004, 0.009);
        } else {
          vec3 asphalt = mix(vec3(0.050, 0.046, 0.046), vec3(0.034, 0.038, 0.040), 1.0 - road) * (0.7 + 0.6 * grain);
          float glow = max(pools(vec2(columnX - 1.0, p.y), 3.2) * (1.0 - highway), pools(vec2(rowZ - 1.0, p.x), 3.2)) * 1.0;
          glow = mix(glow, 0.34, smoothstep(60.0, 170.0, distance));
          float median = exp(-pow(abs(p.x + 7.5) * 0.55, 2.0)) * (0.65 + 0.35 * cos(p.y * 1.7));
          glow = max(glow * (0.3 + 0.7 * road), highway * (0.5 + median * 0.6));
          // Forecourts, gardens and car parks break up the plots.
          vec2 plot = floor(p / 1.6);
          glow = max(glow, (1.0 - road) * step(0.86, hash(plot)) * (0.4 + 0.5 * hash(plot + 3.0)));
          colour = asphalt * (vec3(0.05, 0.07, 0.13) + vec3(9.5, 4.3, 1.25) * glow * glow * 1.25);
          float lane = abs(fract((p.x + 11.0) / 0.7) - 0.5) * 0.7;
          float dash = step(0.5, fract(p.y * 0.55));
          float paint = (1.0 - smoothstep(0.018, 0.03 + fwidth(p.x), 0.35 - lane)) * dash * highway * step(0.3, abs(p.x + 7.5));
          colour += vec3(0.9, 0.7, 0.45) * paint * 0.22 * (1.0 - smoothstep(20.0, 80.0, distance));
          colour *= mix(1.0, openness(vW, vec3(0.0, 1.0, 0.0)), step(max(abs(p.x), abs(p.y)), 58.0) * 0.8);
        }
        gl_FragColor = vec4(finish(colour, vW, st.w, distance), 1.0);
      }`})}(o));x.renderOrder=2,t.add(x);let S=function(e){return new v({uniforms:Q({...e,uSize:{value:1}}),vertexShader:`
      attribute vec4 traits; uniform float uSize; varying vec3 vColor;
      ${Z}
      void main() {
        vec4 st = stateAt(position);
        // Leave before the expensive part for points that are not showing.
        if (st.x * (1.0 - st.y) < 0.5) { vColor = vec3(0.0); gl_PointSize = 1.0; gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        float seed = traits.y, style = traits.z;
        vec3 c = mix(vec3(0.10, 0.17, 0.34), vec3(0.20, 0.27, 0.42), traits.w);
        float size = 0.8;
        if (style < 2.5 && abs(normal.y) < 0.5) {
          vec4 lamp = tenant(floor(vec2(traits.x, position.y) / cellSize(seed)), seed);
          if (lamp.a > 0.0) { c = lamp.rgb * (0.7 + lamp.a * 0.75); size = 1.25; }
          if (style > 0.5 && style < 1.5) { c = mix(c, mix(vec3(1.0, 0.78, 0.52), vec3(0.72, 0.86, 1.0), smoothstep(8.0, 46.0, position.y)) * 1.1, 0.62); size = 1.1; }
        }
        if (style > 3.5) c = position.x > ${K.x0.toFixed(1)} && position.x < ${K.x1.toFixed(1)} ? vec3(1.0, 0.58, 0.24) * (0.35 + traits.w * 0.6) : vec3(0.26, 0.18, 0.14) * (0.5 + traits.w);
        vColor = c + vec3(1.0, 0.6, 0.2) * st.w * 1.5;
        // Points lift off the surface as the sweep arrives, then settle.
        float s = mix(-78.0, 96.0, uSweep.x) - sweepCoord(position);
        vec3 p = position + normal * exp(-max(s, 0.0) * 0.2) * traits.w * 3.4 * step(0.001, uSweep.x) * step(uSweep.x, 0.999);
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(uSize * size * (0.7 + traits.w * 0.6) * 96.0 / -mv.z, 1.5, 7.0);
      }`,fragmentShader:`varying vec3 vColor; void main() { if (length(gl_PointCoord - 0.5) > 0.5) discard; gl_FragColor = vec4(vColor, 1.0); }`})}(o),w=new m(function(e,t,n,r){let i=X(99),a=[],o=0;for(let t of e)o+=(t.w*t.d+2*t.h*(t.w+t.d))*(t.style===J?1.7:1),a.push(o);let s=new Float32Array(r*3),c=new Float32Array(r*3),u=new Float32Array(r*4),d=new F,f=new F,p=new l,m=0,h=(e,t,n)=>{s.set([d.x+f.x*.05,d.y+f.y*.05,d.z+f.z*.05],m*3),c.set([f.x,f.y,f.z],m*3),u.set([e,t,n,i()],m*4),m+=1},g=new nt(n).build(),_=new N,v=Math.floor(r*.09);for(;m<v;)g.sample(d,f,_,p),h(p.x,Math.round(p.x/4)/100,q);let y=Math.floor(r*.15);for(;m<v+y;)d.set((i()-.5)*116,0,(i()-.5)*116),f.set(0,1,0),Math.abs(t.at(d.x,d.z))<.01&&h(0,0,4);let b=0;for(;m<r&&b<r*12;){b+=1;let n=i()*o,r=0,s=a.length-1;for(;r<s;){let e=r+s>>1;a[e]<n?r=e+1:s=e}let c=e[r],l=i()-.5,u=i()-.5,p=c.w*c.d,m=c.h*c.d,g=i()*(p+2*m+2*c.h*c.w),_=i()<.5?-1:1;g<p?(d.set(c.x+l*c.w,c.y+c.h/2,c.z+u*c.d),f.set(0,1,0)):g<p+2*m?(d.set(c.x+_*c.w/2,c.y+l*c.h,c.z+u*c.d),f.set(_,0,0)):(d.set(c.x+l*c.w,c.y+u*c.h,c.z+_*c.d/2),f.set(0,0,_)),t.at(d.x+f.x*.2,d.z+f.z*.2)>d.y+.05||h(f.x?-d.z*f.x:d.x*f.z,c.seed,c.style)}let x=new k;return x.setAttribute(`position`,new P(s.subarray(0,m*3),3)),x.setAttribute(`normal`,new P(c.subarray(0,m*3),3)),x.setAttribute(`traits`,new P(u.subarray(0,m*4),4)),x}(n,i,f,e),S);w.frustumCulled=!1,t.add(w);let T=function(e){return new v({side:1,depthWrite:!1,uniforms:Q({...e,uDark:{value:0}}),vertexShader:`varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,fragmentShader:`
      varying vec3 vDir; uniform float uDark;
      ${Z}
      void main() {
        vec3 d = normalize(vDir);
        vec3 c = skyAt(d);
        // Thin cloud, lit from below by the city.
        vec2 q = d.xz / (max(d.y, 0.0) + 0.22);
        float cloud = smoothstep(0.46, 0.78, texture2D(uNoise, q * 0.085 + uTime * 0.0006).r * 0.65 + texture2D(uNoise, q * 0.23 - uTime * 0.0009).g * 0.35);
        c += vec3(0.034, 0.030, 0.042) * cloud * smoothstep(0.0, 0.12, d.y) * exp(-d.y * 2.2);
        vec2 g = vec2(atan(d.x, d.z) * 90.0, d.y * 110.0);
        vec2 off = fract(g) - 0.5;
        c += vec3(0.6, 0.7, 1.0) * step(0.985, hash(floor(g))) * exp(-dot(off, off) * 170.0) * smoothstep(0.15, 0.6, d.y) * (1.0 - cloud) * 0.8;
        gl_FragColor = vec4(mix(c, vec3(0.004, 0.007, 0.016), uDark), 1.0);
      }`})}(o),U=new I(new tr(600,32,20),T);U.renderOrder=3,t.add(U);let A=function(e){let t=X(4),n=new p,r={value:1},i=new _,a=new ue(1,1,1);i.index=a.index,i.setAttribute(`position`,a.getAttribute(`position`));let o=[],s=[],c=(e,n,r,i,a,c=t())=>{o.push(e,n,r,c),s.push(i,a,t())};for(let e=0;e<620;e+=1){let e=Math.floor(t()*4),n=t()<.5?1:-1;c(0,-7.5+n*(.65+e*.72),n,5+(3-e)*1.1+t()*2,.4+t()*.5)}for(let e=0;e<620;e+=1){let e=t()<.5?1:-1;t()<.5?c(1,-45.5+Math.floor(t()*8)*13+e*.45,e,2.2+t()*1.8,.3):c(0,[-42.5,-29.75,11,24,37,50][Math.floor(t()*6)]+e*.45,e,2.2+t()*1.8,.3)}for(let e=0;e<5;e+=1)c(2,-12.4,1,6,1.7,e*.0085);i.setAttribute(`route`,new et(new Float32Array(o),4)),i.setAttribute(`kind`,new et(new Float32Array(s),3)),i.instanceCount=s.length/3;let l=new I(i,new v({uniforms:Q({...e,uFade:r}),vertexShader:`
      attribute vec4 route; attribute vec3 kind; varying vec3 vC; uniform float uFade;
      ${Z}
      void main() {
        float span = route.x > 0.5 && route.x < 1.5 ? 110.0 : 190.0;
        float along = fract(route.w + uTime * kind.x * route.z / span) * span - (span > 150.0 ? 132.0 : 55.0);
        bool metro = route.x > 1.5;
        vec3 size = metro ? vec3(0.42, 0.42, kind.y) : vec3(0.17, 0.09, kind.y);
        vec3 at = metro ? vec3(route.y, 1.52, along) : vec3(route.y, 0.12, along);
        vec3 local = position * size;
        vec3 w = at + local;
        if (route.x > 0.5 && !metro) w = vec3(along, 0.12, route.y) + local.zyx;
        // Cars coming towards the viewer show headlights, those leaving show tail lights.
        bool towards = route.x > 0.5 ? kind.z > 0.5 : route.z > 0.0;
        vC = metro ? vec3(1.3, 1.6, 2.0) : towards ? vec3(3.4, 2.9, 2.1) : vec3(3.0, 0.22, 0.07);
        // Keep crossing traffic out of the lake and from under the towers.
        bool wet = w.x > ${G.x0.toFixed(1)} && w.x < ${G.x1.toFixed(1)} && w.z > ${G.z0.toFixed(1)} && w.z < ${G.z1.toFixed(1)};
        vec4 st = stateAt(w);
        float d = distance(cameraPosition, w);
        vC *= (0.55 + kind.z * 0.6) * exp(-d * 0.008);
        gl_Position = wet || st.x > 0.5 || uFade < 0.01 || (!metro && heightAt(w.xz) > 0.5) ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,fragmentShader:`varying vec3 vC; void main() { gl_FragColor = vec4(vC, 1.0); }`}));l.frustumCulled=!1,n.add(l);let u=[],f=[],h=new N(2.2,1.12,.4),g=new N(1.7,1.5,1.25),y=new N(.7,1.1,1.7),b=(e,t,n,r,i,a)=>{u.push(e,t,n,a),f.push(r.r*i,r.g*i,r.b*i)};for(let e=0;e<15e3;e+=1){let e=(t()-.5)*620,n=30-t()**1.3*400;if(Math.abs(e)<58&&n>-58)continue;let r=t()<.62,i=r&&t()<.5?Math.round(e/26)*26+(t()-.5):e,a=r&&i===e?Math.round(n/13)*13+(t()-.5):n;b(i,.3+(r?0:t()*2.2),a,r?h:t()<.6?g:y,.3+t()*.8,1)}for(let e=-132;e<58;e+=3.2)b(-7.5,1,e,h,1.5,1.5),b(-11.2,.9,e,h,1,1.2),b(-3.8,.9,e,h,1,1.2);for(let e=0;e<1;e+=.026)b(G.x0+(G.x1-G.x0)*e,.4,G.z1+.5,g,.9,1.1),b(G.x0+(G.x1-G.x0)*e,.4,G.z0-.5,h,1.2,1.2),b(G.x0-.5,.4,G.z0+(G.z1-G.z0)*e,h,1.1,1.1),b(G.x1+.5,.4,G.z0+(G.z1-G.z0)*e,h,1.1,1.1);for(let e of[-42.5,-29.75,11,24,37,50])for(let t=-57;t<57;t+=3.2)e>G.x0&&e<G.x1+1&&t>G.z0-1&&t<G.z1+1||b(e+1,.8,t,h,.95,1.1);for(let e=-45.5;e<50;e+=13)for(let t=-56;t<57;t+=3.2)(t<-12||t>-3)&&!(t>G.x0-1&&t<G.x1+1&&e>G.z0-1&&e<G.z1+1)&&b(t,.8,e+1,h,.95,1.1);let x=new N(5,.35,.2);for(let[e,t,n]of[[17.5,62.1,-27],[30.5,31.6,-13],[-26,36,-36.4],[-20,31,-33.8]])b(e,t,n,x,1,-2.6);let S=new k;S.setAttribute(`position`,new d(u.filter((e,t)=>t%4!=3),3)),S.setAttribute(`extent`,new d(u.filter((e,t)=>t%4==3),1)),S.setAttribute(`tint`,new d(f,3));let C=new m(S,new v({uniforms:Q({...e,uFade:r,uSize:{value:1}}),transparent:!0,depthWrite:!1,blending:2,vertexShader:`
      attribute float extent; attribute vec3 tint; varying vec3 vC; uniform float uFade; uniform float uSize;
      ${Z}
      void main() {
        vec4 mv = viewMatrix * vec4(position, 1.0);
        float twinkle = 0.86 + 0.14 * sin(uTime * 2.3 + position.x * 7.0 + position.z * 3.0);
        if (extent < 0.0) twinkle = smoothstep(0.1, 0.9, sin(uTime * 2.4 + position.x));
        vC = tint * twinkle * uFade * exp(mv.z * 0.0062) * step(stateAt(position).x, 0.5);
        gl_PointSize = clamp(uSize * abs(extent) * 105.0 / -mv.z, 1.6, 11.0);
        gl_Position = uFade < 0.01 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mv;
      }`,fragmentShader:`varying vec3 vC; void main() { float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(vC * pow(max(1.0 - d, 0.0), 1.6), 1.0); }`}));return C.frustumCulled=!1,C.name=`lamps`,n.add(C),{group:n,fade:r}}(o);A.group.children.forEach(e=>{e.renderOrder=4}),t.add(A.group);let oe=new a(0xffe6c4,3);oe.position.copy(rr).multiplyScalar(60),t.add(oe,new te(9416959,3156010,1.3));let j=new cr(i);return j.group.children.forEach(e=>{e.renderOrder=5}),t.add(j.group),{scene:t,uniforms:o,heights:i,balls:j,sky:T,points:S,cloud:w,lights:A}}(t.pointCount??3e5);let{scene:n,lights:r}=this.city;this.lampSize=r.group.getObjectByName(`lamps`).material.uniforms.uSize,this.water=new st(new s(G.x1-G.x0,G.z1-G.z0),{textureWidth:512,textureHeight:512,clipBias:.01,shader:ti,multisample:0}),this.water.rotation.x=-Math.PI/2,this.water.position.set((G.x0+G.x1)/2,nr,(G.z0+G.z1)/2);let o=this.water.onBeforeRender,u=0;this.water.onBeforeRender=(...e)=>{u+=1,(this.singleFrame||u%2)&&o.apply(this.water,e)},n.add(this.water),this.office=new rt(ei),this.composer=new nn(this.renderer,new x(1,1,{type:U,samples:4})),this.composer.addPass(new rn(n,this.camera)),this.bloom=new on(new l(256,256),.26,.35,1);let f=this.bloom.setSize.bind(this.bloom);this.bloom.setSize=(e,t)=>f(Math.ceil(e/3),Math.ceil(t/3)),this.composer.addPass(this.bloom),this.composer.addPass(new sn),this.takePhotos(),t.still||n.add(this.office.footage,this.office.frame),this.settle(3)}takePhotos(){let{scene:e}=this.city;this.city.balls.sync(0);let t=new w(42,1.5,.4,1200),n=[];for(let r=0;r<11;r+=1){let i=-.5+r/10*3.5,a=new F(13+Math.cos(i)*33,r%2==0?34:24,-16+Math.sin(i)*36);t.position.copy(a),t.lookAt(15,r%3==0?24:15,-20),t.updateMatrixWorld();let o=new x(384,256,{samples:4});o.texture.colorSpace=f,o.texture.generateMipmaps=!0,o.texture.minFilter=ut,this.renderer.setRenderTarget(o),this.renderer.render(e,t);let c=new T({map:o.texture,side:2,transparent:!0,fog:!1,color:0xffffff});this.photoMaterials.push(c);let l=new I(new s(6.9,4.6),c);l.position.set(0,0,-6);let u=new p;u.position.copy(a),u.quaternion.copy(t.quaternion),u.add(l),this.photos.add(u),u.updateMatrixWorld(!0);let d=(e,t)=>new F(e*3.45,t*2.3,-6).applyMatrix4(u.matrixWorld),m=[d(-1,-1),d(1,-1),d(1,1),d(-1,1)];m.forEach((e,t)=>n.push(...a.toArray(),...e.toArray(),...e.toArray(),...m[(t+1)%4].toArray()))}this.renderer.setRenderTarget(null);let r=new k;r.setAttribute(`position`,new d(n,3));let i=new ot({color:0xffe2b0,transparent:!0,fog:!1});this.photoMaterials.push(i),this.photos.add(new A(r,i)),this.photos.visible=!1,e.add(this.photos)}resize(e,t){this.size.set(Math.max(1,e),Math.max(1,t)),this.applySize(),this.draw(0)}applySize(){let e=this.options.still?1/0:Math.sqrt(21e5/(this.size.x*this.size.y));this.ratio=Math.min(window.devicePixelRatio||1,this.quality,Math.max(.9,e)),this.renderer.setPixelRatio(this.ratio),this.renderer.setSize(this.size.x,this.size.y,!1),this.composer.setPixelRatio(this.ratio),this.composer.setSize(this.size.x,this.size.y),this.city.points.uniforms.uSize.value=this.ratio*this.size.y/780,this.lampSize.value=this.ratio*this.size.y/780}setProgress(e){this.target=D.clamp(e,0,dr.length-1),this.lastInput=performance.now(),!this.running&&!this.disposed&&(this.progress=this.target,this.draw(0))}setFootage(e,t=!1){this.office.setVideo(e,t),!this.running&&!this.disposed&&this.draw(0)}setPointer(e,t=0){this.pointerActive=e!==null,e!==null&&this.pointer.set(e,t),this.lastInput=performance.now()}start(){this.running||this.disposed||(this.running=!0,this.last=performance.now(),this.started=this.last,this.slowFrames=0,this.frame=requestAnimationFrame(this.tick))}stop(){this.running=!1,this.office.play(!1),cancelAnimationFrame(this.frame)}tick=e=>{if(!this.running)return;this.frame=requestAnimationFrame(this.tick);let t=e-this.lastInput<1600||this.target>3.1||Math.abs(this.target-this.progress)>.002;if(e-this.lastDraw<(t?14:31))return;let n=Math.min(Math.max(0,e-this.last)/1e3,.1);this.last=this.lastDraw=e,t&&this.adapt(n),this.progress=D.damp(this.progress,this.target,5.5,n),this.draw(n)};adapt(e){performance.now()-this.started<2500||(this.slowFrames=e>.027?this.slowFrames+1:Math.max(0,this.slowFrames-2),this.slowFrames>24&&this.ratio>.9&&(this.quality=Math.max(.9,this.ratio-.2),this.slowFrames=0,this.applySize()))}draw(e){this.singleFrame=e===0;let{uniforms:t,balls:n,sky:r,lights:i}=this.city,a=this.progress;t.uTime.value+=e;let o=$(a,1.18,1.86),s=$(a,2.16,2.86),c=$(a,3.1,3.7);t.uSweep.value.set(o,s,c);let u=Math.max($(a,1.2,1.75)*.97-s*.1,0);r.uniforms.uDark.value=u,i.fade.value=1-$(a,1.2,1.7),i.group.visible=i.fade.value>.01;let d=this.water.material.uniforms;d.uTime.value=t.uTime.value,d.uDark.value=u;let f=$(a,.5,.95)*(1-$(a,1.35,1.8));this.photos.visible=f>.01,this.photoMaterials.forEach(e=>{e.opacity=f});let p=Math.min(Math.floor(a),dr.length-2),m=$(a-p,0,1),[h,g]=[dr[p],dr[p+1]],_=new F(...h.eye).lerp(new F(...g.eye),m),v=new F(...h.look).lerp(new F(...g.look),m),y=this.size.x/this.size.y<.95;this.sway.lerp(this.pointerActive?this.pointer:new l(0,0),Math.min(1,e*2.4));let b=v.clone().sub(_).cross(new F(0,1,0)).normalize();_.addScaledVector(b,this.sway.x*2.2+(this.options.still?0:Math.sin(t.uTime.value*.16)*.9)),_.y+=this.sway.y*1.2,this.camera.position.copy(_),this.camera.lookAt(v),this.camera.fov=D.lerp(h.fov,g.fov,m)+(y?14:0),this.camera.aspect=this.size.x/this.size.y,this.options.still?this.camera.clearViewOffset():y?this.camera.setViewOffset(this.size.x,this.size.y,0,this.size.y*.16,this.size.x,this.size.y):this.camera.setViewOffset(this.size.x,this.size.y,-this.size.x*.2,0,this.size.x,this.size.y),this.camera.updateProjectionMatrix(),this.camera.updateMatrixWorld(),this.office.update(a,e,this.camera.aspect,this.sway,this.camera),this.office.play(this.running&&a<.72);let x=this.office.cover>=1;this.city.scene.children.forEach(e=>{e!==this.office.footage&&e!==this.office.frame&&e!==this.photos&&e!==i.group&&(e.visible=!x)}),x&&(i.group.visible=!1);let S=this.pointerActive&&a<.75&&!this.office.footage.visible;if(this.pointerActive){this.raycaster.setFromCamera(this.pointer,this.camera);let t=this.city.heights.pick(this.raycaster.ray.origin,this.raycaster.ray.direction);t&&this.lens.lerp(t,this.lensRadius<.2?1:Math.min(1,e*9))}this.lensRadius=D.damp(this.lensRadius,S?7.5:0,6,e),t.uLens.value.set(this.lens.x,this.lens.y,this.lens.z,this.lensRadius),this.city.cloud.visible=!x&&s<1&&(o>0||this.lensRadius>.02),c>.02&&n.step(e),n.sync(c),this.bloom.strength=(.26-o*.12)*(1-this.office.presence),this.composer.render(e)}settle(e){for(let t=0;t<e;t+=1/30)this.city.balls.step(1/30)}dispose(){this.stop(),this.disposed=!0,this.city.scene.traverse(e=>{e.geometry?.dispose(),(e.material?Array.isArray(e.material)?e.material:[e.material]:[]).forEach(e=>{e.map?.dispose(),e.dispose()})}),this.city.uniforms.uNoise.value.dispose(),this.city.uniforms.uHeights.value.dispose(),this.water.dispose(),this.office.dispose(),this.composer.dispose(),this.renderer.dispose()}},ri=t();function ii({progressRef:e,sceneRef:t,paused:n,onReady:r,onUnavailable:i}){let a=L.useRef(null),o=L.useRef(null),s=L.useRef(!0),c=L.useRef(n);L.useEffect(()=>{let e=!1,t;return queueMicrotask(()=>{e||(t=l())}),()=>{e=!0,t?.()}},[]);let l=()=>{let n=a.current,l=n?.parentElement;if(!n||!l)return;let u;try{u=new ni(n,{pointCount:window.innerWidth<720?17e4:42e4})}catch{i();return}o.current=u,u.setProgress(e.current),t.current=e=>u.setProgress(e);let d=()=>{s.current&&!c.current&&!document.hidden?u.start():u.stop()},f=new ResizeObserver(()=>u.resize(l.clientWidth,l.clientHeight));f.observe(l);let p=new IntersectionObserver(([e])=>{s.current=e.isIntersecting,d()});p.observe(l),document.addEventListener(`visibilitychange`,d);let m=e=>{if(e.pointerType===`touch`)return;let t=n.getBoundingClientRect(),r=e.target?.closest?.(`button, a, .site-header, .story-copy`);!(e.clientY<t.bottom&&e.clientY>t.top)||r?u.setPointer(null):u.setPointer((e.clientX-t.left)/t.width*2-1,1-(e.clientY-t.top)/t.height*2)},h=()=>u.setPointer(null),_=e=>{e.preventDefault(),u.stop(),i()};window.addEventListener(`pointermove`,m,{passive:!0}),document.documentElement.addEventListener(`pointerleave`,h),n.addEventListener(`webglcontextlost`,_);let v=0,y=0,b=!1,x=()=>{b||(b=!0,clearTimeout(y),v=requestAnimationFrame(()=>r()))},S=null;return g?(S=document.createElement(`video`),S.muted=S.loop=S.playsInline=!0,S.preload=`auto`,S.addEventListener(`loadeddata`,()=>{u.setFootage(S,!b),x()},{once:!0}),S.addEventListener(`error`,x,{once:!0}),S.src=g,y=window.setTimeout(x,2500)):x(),()=>{cancelAnimationFrame(v),clearTimeout(y),S?.removeAttribute(`src`),S?.load(),f.disconnect(),p.disconnect(),document.removeEventListener(`visibilitychange`,d),window.removeEventListener(`pointermove`,m),document.documentElement.removeEventListener(`pointerleave`,h),n.removeEventListener(`webglcontextlost`,_),o.current=null,t.current=null,u.dispose()}};return L.useEffect(()=>{c.current=n,n||document.hidden||!s.current?o.current?.stop():o.current?.start()},[n]),ri.jsx(`canvas`,{ref:a,"aria-hidden":`true`})}export{ii as default};