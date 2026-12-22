import sys
from PIL import Image
name,cols,w,*ps=sys.argv[1:]; cols=int(cols); w=int(w); im=[Image.open(f'b-{name}-{p}.png').convert('RGB') for p in ps]; h=round(im[0].height*w/im[0].width)
s=Image.new('RGB',(cols*(w+6),-(-len(im)//cols)*(h+6)),(255,0,255))
for i,x in enumerate(im): s.paste(x.resize((w,h)),(i%cols*(w+6),i//cols*(h+6)))
s.save(f'grid-{name}.png')
