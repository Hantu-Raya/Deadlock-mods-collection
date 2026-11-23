import bpy
for o in bpy.data.objects:
    if o.name.startswith('Icosphere') or o.name.endswith('.skeleton'): o.hide_render=True
