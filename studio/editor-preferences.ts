import { z } from 'zod';
const preferencesSchema = z.object({
 libraryWidth:z.number().min(120).max(300).default(190),rightWidth:z.number().min(240).max(600).default(320),
 rightOpen:z.boolean().default(true),drawerOpen:z.boolean().default(false),drawerHeight:z.number().min(80).max(700).default(260),
});
export type EditorPreferences=z.infer<typeof preferencesSchema>;
const key='runspell.canvas.panels';
export function loadEditorPreferences():EditorPreferences{try{return preferencesSchema.parse(JSON.parse(localStorage.getItem(key)??'{}'));}catch{return preferencesSchema.parse({});}}
export function saveEditorPreferences(patch:Partial<EditorPreferences>):void{try{localStorage.setItem(key,JSON.stringify(preferencesSchema.parse({...loadEditorPreferences(),...patch})));}catch{/* Presentation preferences do not replace or block authoritative drafts. */}}
